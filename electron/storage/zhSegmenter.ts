/**
 * 零编译中文预分词与 FTS5 安全查询构建器（Node 24 内置 Intl.Segmenter）。
 *
 * 设计要点：
 * - 不引入任何 C++ 原生分词包（零 nodejieba / 零平台编译风险），使用 Node 内置
 *   `Intl.Segmenter('zh-CN', { granularity: 'word' })` 执行基础分词。
 * - 对连续汉字片段（≥2 字）额外补充 2 字滑窗二元组（如「图书馆」→ 保留「图书」「馆」
 *   并补出「书馆」；「睡眠质量」→ 保留「睡眠」「质量」并补出「眠质」；「高数」补出「高数」），
 *   兼顾 1/2/3+ 字查询精确命中与完整词 BM25 重排优势。
 * - 对查询构造层提供 FTS5 保留符号与布尔运算符剥离/转义，彻底防止用户输入特殊符号触发
 *   `fts5: syntax error`。
 */

const wordSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

const HANZI_CHAR_REGEX = /\p{Script=Han}/u;
const HANZI_RUN_REGEX = /\p{Script=Han}+/gu;
const FTS5_RESERVED_SYMBOLS_REGEX = /["*:()\-^]/g;
const FTS5_BOOLEAN_OPERATOR_REGEX = /^(AND|OR|NOT|NEAR)$/;

const MAX_QUERY_TERMS = 64;
const MAX_FALLBACK_TERMS = 24;
const MAX_RAW_QUERY_LENGTH = 2048;
const MAX_SINGLE_NON_HANZI_TOKEN_LENGTH = 128;
const MAX_BIGRAMS_PER_HANZI_RUN = 64;

const CHINESE_STOP_CHARS = new Set<string>(
  '的了是在我你他她它们这那就也都和有个人吗呢吧啊哦嗯请帮给说把被到对为与及而但还又很太真么着过得地之其以从向于',
);

const isStopwordBigram = (bigram: string): boolean => {
  const chars = Array.from(bigram);
  return chars.length > 0 && chars.every((ch) => CHINESE_STOP_CHARS.has(ch));
};

const containsStopChar = (token: string): boolean => {
  for (const ch of token) {
    if (CHINESE_STOP_CHARS.has(ch)) return true;
  }
  return false;
};

const isHanziRun = (text: string): boolean => {
  if (text.length === 0) return false;
  for (const ch of text) {
    if (!HANZI_CHAR_REGEX.test(ch)) return false;
  }
  return true;
};

const addUnique = (target: string[], seen: Set<string>, token: string): void => {
  if (token.length === 0 || seen.has(token)) return;
  seen.add(token);
  target.push(token);
};

const collectWordLikeSegments = (text: string): string[] => {
  const result: string[] = [];
  for (const part of wordSegmenter.segment(text)) {
    if (!part.isWordLike) continue;
    const trimmed = part.segment.trim();
    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }
  return result;
};

/**
 * 提取检索词元（去重并保持首次出现顺序）：
 * - 中文词元、英文单词（小写）与数字；跳过标点与纯空白。
 * - 对连续 ≥3 个汉字片段额外生成 2 字滑窗二元组（同时也对被拆成单字的 2 字连续汉字补出整词），
 *   同时保留 `Intl.Segmenter` 的完整切词。
 */
export const tokenizeForSearch = (text: string): string[] => {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return [];
  }

  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const seg of collectWordLikeSegments(text)) {
    addUnique(tokens, seen, seg.toLowerCase());
  }

  for (const match of text.matchAll(HANZI_RUN_REGEX)) {
    const chars = Array.from(match[0]);
    if (chars.length < 2) continue;
    for (let index = 0; index <= chars.length - 2; index += 1) {
      addUnique(tokens, seen, chars[index]! + chars[index + 1]!);
    }
  }

  return tokens;
};

/**
 * 生成写入 FTS5 `unicode61 remove_diacritics 2'` 影子列的分词文本：
 * 保留跨句自然词频（TF）供 BM25 重排，并在连续汉字片段内补充未被完整切出的 2 字滑窗词元。
 */
export const segmentForFtsIndex = (text: string): string => {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return '';
  }

  const output: string[] = [];

  for (const seg of collectWordLikeSegments(text)) {
    const normalized = seg.toLowerCase();
    output.push(normalized);

    if (isHanziRun(normalized)) {
      const chars = Array.from(normalized);
      if (chars.length >= 3) {
        for (let index = 0; index <= chars.length - 2; index += 1) {
          output.push(chars[index]! + chars[index + 1]!);
        }
      }
    }
  }

  // 针对未被整词合并但紧邻的汉字片段（如「高数作业」中的「高」「数」，或「图书馆」跨词边界「书馆」），
  // 补充该连续汉字串内未在首轮整词与 ≥3 字整词滑窗中输出过的 2 字滑窗词元，避免重复计入 TF。
  for (const match of text.matchAll(HANZI_RUN_REGEX)) {
    const run = match[0];
    const chars = Array.from(run);
    if (chars.length < 2) continue;
    const runSegs = collectWordLikeSegments(run);
    const coveredBigrams = new Set<string>(runSegs);
    for (const seg of runSegs) {
      const segChars = Array.from(seg);
      if (segChars.length >= 3) {
        for (let index = 0; index <= segChars.length - 2; index += 1) {
          coveredBigrams.add(segChars[index]! + segChars[index + 1]!);
        }
      }
    }
    for (let index = 0; index <= chars.length - 2; index += 1) {
      const bigram = chars[index]! + chars[index + 1]!;
      if (!coveredBigrams.has(bigram)) {
        output.push(bigram);
      }
    }
  }

  return output.join(' ');
};

const stripReservedFromRaw = (rawQuery: string): string =>
  rawQuery
    .slice(0, MAX_RAW_QUERY_LENGTH)
    .replaceAll('\0', ' ')
    .replace(FTS5_RESERVED_SYMBOLS_REGEX, ' ')
    .split(/\s+/)
    .filter((chunk) => chunk.length > 0)
    .join(' ');

const quoteFtsToken = (token: string): string => `"${token.replace(/"/g, '""')}"`;

/**
 * 从原始用户输入中提取用于参数化 LIKE 降级保底与摘录高亮的干净检索词。
 * 自动剥离 FTS5 保留符号；独立大写布尔关键词转小写作为字面检索词保留。
 */
export const extractFallbackSearchTerms = (rawQuery: string): string[] => {
  if (typeof rawQuery !== 'string') return [];
  const sanitized = stripReservedFromRaw(rawQuery);
  if (sanitized.trim().length === 0) return [];

  const terms: string[] = [];
  const seen = new Set<string>();

  for (const seg of collectWordLikeSegments(sanitized)) {
    if (isHanziRun(seg)) continue;
    const cleaned = seg.replace(FTS5_RESERVED_SYMBOLS_REGEX, '').trim().toLowerCase();
    if (cleaned.length > 0) {
      addUnique(terms, seen, cleaned);
    }
  }

  for (const match of sanitized.matchAll(HANZI_RUN_REGEX)) {
    const run = match[0];
    const chars = Array.from(run);
    if (chars.length === 1) {
      addUnique(terms, seen, chars[0]!);
      continue;
    }

    if (chars.length <= 6) {
      addUnique(terms, seen, run);
    }
    for (const seg of collectWordLikeSegments(run)) {
      if (Array.from(seg).length >= 2) {
        addUnique(terms, seen, seg);
      }
    }
    for (let index = 0; index <= chars.length - 2; index += 1) {
      addUnique(terms, seen, chars[index]! + chars[index + 1]!);
    }
  }

  return terms.slice(0, MAX_FALLBACK_TERMS);
};

const buildHanziRunClause = (
  run: string,
  termOperator: FtsTermOperator = 'OR',
): { clause: string; isCompoundOr: boolean } | null => {
  const chars = Array.from(run);
  if (chars.length === 0) return null;
  if (chars.length === 1) {
    return { clause: quoteFtsToken(run), isCompoundOr: false };
  }
  if (chars.length === 2) {
    const segs = collectWordLikeSegments(run);
    if (segs.length === 1 && segs[0] === run) {
      return { clause: quoteFtsToken(run), isCompoundOr: false };
    }
    const combo = `(${quoteFtsToken(chars[0]!)} AND ${quoteFtsToken(chars[1]!)})`;
    return { clause: `${quoteFtsToken(run)} OR ${combo}`, isCompoundOr: true };
  }

  const segs = collectWordLikeSegments(run);
  const multiCharSegs: string[] = [];
  const seenSeg = new Set<string>();
  for (const seg of segs) {
    if (Array.from(seg).length >= 2) {
      addUnique(multiCharSegs, seenSeg, seg);
    }
  }

  if (termOperator === 'AND' && multiCharSegs.length >= 2) {
    const contentSegs = multiCharSegs.filter((s) => !isStopwordBigram(s));
    const chosen = (contentSegs.length >= 2 ? contentSegs : multiCharSegs).slice(0, MAX_BIGRAMS_PER_HANZI_RUN);
    return {
      clause: chosen.map(quoteFtsToken).join(' AND '),
      isCompoundOr: false,
    };
  }

  const parts: string[] = [];
  const seen = new Set<string>();
  for (const seg of multiCharSegs) {
    if (!isStopwordBigram(seg)) {
      addUnique(parts, seen, quoteFtsToken(seg));
    }
  }

  const contentBigrams: string[] = [];
  const partialStopBigrams: string[] = [];
  const pureStopBigrams: string[] = [];
  const seenBigrams = new Set<string>();
  for (let index = 0; index <= chars.length - 2; index += 1) {
    const rawBg = chars[index]! + chars[index + 1]!;
    if (seenBigrams.has(rawBg)) continue;
    seenBigrams.add(rawBg);
    if (isStopwordBigram(rawBg)) {
      pureStopBigrams.push(rawBg);
    } else if (containsStopChar(rawBg)) {
      partialStopBigrams.push(rawBg);
    } else {
      contentBigrams.push(rawBg);
    }
  }

  let bigramCount = 0;
  for (const bg of [...contentBigrams, ...partialStopBigrams, ...pureStopBigrams]) {
    if (bigramCount >= MAX_BIGRAMS_PER_HANZI_RUN) break;
    const token = quoteFtsToken(bg);
    if (!seen.has(token)) {
      seen.add(token);
      parts.push(token);
      bigramCount += 1;
    }
  }

  if (parts.length === 0) return null;
  return {
    clause: parts.join(' OR '),
    isCompoundOr: parts.length > 1,
  };
};

const buildChunkClause = (
  chunk: string,
  termOperator: FtsTermOperator,
): { clause: string; isCompoundOr: boolean } | null => {
  if (!chunk) {
    return null;
  }

  if (FTS5_BOOLEAN_OPERATOR_REGEX.test(chunk)) {
    return { clause: quoteFtsToken(chunk.toLowerCase()), isCompoundOr: false };
  }

  const hanziMatches = [...chunk.matchAll(HANZI_RUN_REGEX)];
  if (hanziMatches.length === 1 && hanziMatches[0]![0] === chunk) {
    return buildHanziRunClause(chunk, termOperator);
  }

  const subClauses: Array<{ clause: string; isCompoundOr: boolean }> = [];
  const seenSubClauses = new Set<string>();
  const pushSubClause = (item: { clause: string; isCompoundOr: boolean } | null): void => {
    if (!item || seenSubClauses.has(item.clause)) return;
    seenSubClauses.add(item.clause);
    subClauses.push(item);
  };

  for (const part of wordSegmenter.segment(chunk)) {
    if (!part.isWordLike) continue;
    const rawSeg = part.segment.trim();
    if (rawSeg.length === 0) {
      continue;
    }
    if (isHanziRun(rawSeg)) continue;

    const cleaned = rawSeg.replace(FTS5_RESERVED_SYMBOLS_REGEX, '').toLowerCase();
    if (cleaned.length === 0 || cleaned.length > MAX_SINGLE_NON_HANZI_TOKEN_LENGTH) continue;
    pushSubClause({ clause: quoteFtsToken(cleaned), isCompoundOr: false });
  }

  for (const match of hanziMatches) {
    pushSubClause(buildHanziRunClause(match[0], termOperator));
  }

  if (subClauses.length === 0) {
    return null;
  }
  if (subClauses.length === 1) {
    return subClauses[0]!;
  }
  const joiner = termOperator === 'AND' ? ' AND ' : ' OR ';
  return {
    clause: subClauses
      .map((item) => (termOperator === 'AND' && item.isCompoundOr ? `(${item.clause})` : item.clause))
      .join(joiner),
    isCompoundOr: termOperator === 'OR',
  };
};

export type FtsTermOperator = 'AND' | 'OR';

export interface BuildFtsMatchQueryOptions {
  termOperator?: FtsTermOperator;
}

/**
 * 将用户输入安全转换为 SQLite FTS5 `MATCH` 表达式；
 * 默认使用组间 `OR` 供自然语言整句召回并由 BM25 排序；显式搜索可传入 `{ termOperator: 'AND' }`
 * 对空格分隔词组启用组间 `AND` 约束（连续汉字词组内部保留滑窗 `OR` 召回）；
 * 空查询、纯标点或纯 FTS5 运算符返回 `null`。
 */
export const buildFtsMatchQuery = (
  rawQuery: string,
  options?: BuildFtsMatchQueryOptions,
): string | null => {
  if (typeof rawQuery !== 'string') return null;

  const sanitized = stripReservedFromRaw(rawQuery);
  if (sanitized.trim().length === 0) return null;

  const termOperator: FtsTermOperator = options?.termOperator === 'AND' ? 'AND' : 'OR';
  const groupClauses: Array<{ clause: string; isCompoundOr: boolean }> = [];
  const seenGroups = new Set<string>();

  for (const chunk of sanitized.split(/\s+/)) {
    if (groupClauses.length >= MAX_QUERY_TERMS) break;
    const parsed = buildChunkClause(chunk, termOperator);
    if (!parsed || seenGroups.has(parsed.clause)) continue;
    seenGroups.add(parsed.clause);
    groupClauses.push(parsed);
  }

  if (groupClauses.length === 0) {
    // 若全部输入均为超长无空格纯非汉字词（含有效 word-like 片段），提取首个 word-like 片段并按码点截断保底；纯标点则返回 null。
    let fallbackSegment: string | null = null;
    for (const chunk of sanitized.split(/\s+/)) {
      if (chunk.length === 0) continue;
      const firstWord = collectWordLikeSegments(chunk)[0];
      if (firstWord) {
        fallbackSegment = firstWord;
        break;
      }
    }
    if (!fallbackSegment) return null;
    const truncated = Array.from(fallbackSegment)
      .slice(0, MAX_SINGLE_NON_HANZI_TOKEN_LENGTH)
      .join('')
      .toLowerCase();
    return truncated.length > 0 ? quoteFtsToken(truncated) : null;
  }

  if (groupClauses.length === 1) {
    return groupClauses[0]!.clause;
  }

  const joiner = termOperator === 'AND' ? ' AND ' : ' OR ';
  return groupClauses
    .map((item) => (termOperator === 'AND' && item.isCompoundOr ? `(${item.clause})` : item.clause))
    .join(joiner);
};

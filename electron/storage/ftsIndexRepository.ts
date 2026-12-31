/**
 * FTS5 全文检索增量同步与查询仓库（覆盖 `fts_records` 与 `fts_notes`）。
 *
 * 设计要点：
 * - 以 `sha256` content_hash 增量对齐 `journals` / `tasks` / `weeklyReviews` / `reflectionLetters`
 *   及 Markdown 笔记索引，跳过未变更文档、按 `rowid` 主键删除已移除记录，单事务保持原子性。
 * - 查询统一优先通过 `buildFtsMatchQuery` 走 SQLite FTS5 + `bm25()` 权重排序；
 *   对于 1–2 字极短中文或纯精确短词，若 FTS 未命中（或单字子串被整词包裹未拆出）则安全降级
 *   参数化 `LIKE ... ESCAPE '\'` 保底，绝不拼接任何未经转义的 SQL 片段。
 */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  DailyJournal,
  DBData,
  ReflectionLetter,
  Task,
  WeeklyReview,
} from '../../src/types';
import {
  buildFtsMatchQuery,
  extractFallbackSearchTerms,
  segmentForFtsIndex,
  tokenizeForSearch,
} from './zhSegmenter';
import { formatLocalDateFromIso } from '../../src/utils/logicalDate';

export type FtsRecordSourceType = 'journal' | 'task' | 'weeklyReview' | 'reflectionLetter';

export interface FtsSyncStats {
  inserted: number;
  updated: number;
  skipped: number;
  deleted: number;
}

export interface FtsRecordSearchOptions {
  query: string;
  sourceTypes?: readonly FtsRecordSourceType[];
  startDate?: string;
  endDate?: string;
  limit?: number;
  requireAllTerms?: boolean;
}

export interface FtsRecordSearchResult {
  recordKey: string;
  sourceType: FtsRecordSourceType;
  recordDate: string;
  title: string;
  excerpt: string;
  score: number;
  matchSource: 'fts' | 'like';
}

export interface FtsNoteIndexInput {
  notePath: string;
  title: string;
  content: string;
  tags?: readonly string[];
}

export interface FtsNoteSearchOptions {
  query: string;
  limit?: number;
  requireAllTerms?: boolean;
  /** FTS 异常降级时可选提供的全量笔记枚举源，避免受 500 条内存 LRU 缓存上限限制。 */
  noteListFallback?: () => readonly FtsNoteIndexInput[];
}

export interface FtsNoteSearchResult {
  notePath: string;
  title: string;
  excerpt: string;
  tags: string[];
  score: number;
  matchSource: 'fts' | 'like';
}

interface RecordDocCandidate {
  recordKey: string;
  sourceType: FtsRecordSourceType;
  recordDate: string;
  recordEndDate: string;
  title: string;
  rawText: string;
  contentHash: string;
}

interface PreparedRecordDoc extends RecordDocCandidate {
  segmentedTitle: string;
  segmentedText: string;
}

interface NoteDocCandidate {
  notePath: string;
  title: string;
  content: string;
  tags: string[];
  tagsJson: string;
  contentHash: string;
}

interface PreparedNoteDoc extends NoteDocCandidate {
  segmentedTitle: string;
  segmentedText: string;
  tagsText: string;
}

interface ExistingRecordRow {
  rowid: number;
  record_key: string;
  content_hash: string;
}

interface ExistingNoteRow {
  rowid: number;
  note_path: string;
  content_hash: string;
}

interface FtsRecordQueryRow {
  record_key: string;
  source_type: FtsRecordSourceType;
  record_date: string;
  title: string;
  segmented_text: string;
  rank_score?: number;
}

interface FtsNoteQueryRow {
  note_path: string;
  title: string;
  segmented_text: string;
  tags_text: string;
  tags_json?: string | null;
  rank_score?: number;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;
const LIKE_FALLBACK_SCORE = 0.01;
const SINGLE_HANZI_REGEX = /^\p{Script=Han}$/u;
const PURE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FTS5_RESERVED_SYMBOLS_REGEX = /["*:()\-^]/g;
const MAX_LIKE_CHUNKS = 16;
export const MAX_FTS_RAW_CACHE_ENTRIES = 500;

const COLLECTION_TO_FTS_SOURCE_TYPE: Partial<Record<keyof DBData, FtsRecordSourceType>> = {
  journals: 'journal',
  tasks: 'task',
  weeklyReviews: 'weeklyReview',
  reflectionLetters: 'reflectionLetter',
};

const resolveTargetSourceTypes = (
  collections?: ReadonlySet<keyof DBData>,
): ReadonlySet<FtsRecordSourceType> | null => {
  if (!collections) {
    return null;
  }
  const targetTypes = new Set<FtsRecordSourceType>();
  for (const key of collections) {
    const mapped = COLLECTION_TO_FTS_SOURCE_TYPE[key];
    if (mapped) {
      targetTypes.add(mapped);
    }
  }
  return targetTypes;
};

const setLruCacheEntry = <K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries = MAX_FTS_RAW_CACHE_ENTRIES,
): void => {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
};

const getLruCacheEntry = <K, V>(cache: Map<K, V>, key: K): V | undefined => {
  const value = cache.get(key);
  if (value !== undefined) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
};

const toLocalDateKey = (value: string | undefined, dayStartHour = 0): string => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length === 0) return '';
  if (PURE_DATE_RE.test(trimmed)) return trimmed;
  const formatted = formatLocalDateFromIso(trimmed, dayStartHour);
  return formatted || trimmed.slice(0, 10);
};

const sha256 = (parts: readonly unknown[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

const escapeLikePattern = (term: string): string =>
  term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

const clampLimit = (limit: number | undefined): number => {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit)));
};

const extractJournalRawText = (journal: DailyJournal): string =>
  [journal.lifeLog ?? '', journal.mood ?? ''].filter((part) => part.trim().length > 0).join('\n');

const extractTaskRawText = (task: Task): string =>
  [task.title ?? '', task.description ?? ''].filter((part) => part.trim().length > 0).join('\n');

const extractWeeklyReviewRawText = (review: WeeklyReview): string =>
  [review.content ?? '', review.nextWeekPlan ?? '']
    .filter((part) => part.trim().length > 0)
    .join('\n');

const extractReflectionLetterRawText = (letter: ReflectionLetter): string => {
  const parts: string[] = [];
  if (Array.isArray(letter.observations)) {
    for (const obs of letter.observations) {
      if (typeof obs?.text === 'string' && obs.text.trim().length > 0) {
        parts.push(obs.text.trim());
      }
    }
  }
  if (letter.suggestedAction) {
    if (typeof letter.suggestedAction.title === 'string' && letter.suggestedAction.title.trim()) {
      parts.push(letter.suggestedAction.title.trim());
    }
    if (typeof letter.suggestedAction.note === 'string' && letter.suggestedAction.note.trim()) {
      parts.push(letter.suggestedAction.note.trim());
    }
    if (
      typeof letter.suggestedAction.rewrittenTitle === 'string' &&
      letter.suggestedAction.rewrittenTitle.trim()
    ) {
      parts.push(letter.suggestedAction.rewrittenTitle.trim());
    }
  }
  if (
    letter.lastWeekReview &&
    typeof letter.lastWeekReview.comment === 'string' &&
    letter.lastWeekReview.comment.trim()
  ) {
    parts.push(letter.lastWeekReview.comment.trim());
  }
  if (typeof letter.encouragement === 'string' && letter.encouragement.trim()) {
    parts.push(letter.encouragement.trim());
  }
  return parts.join('\n');
};

const resolveTaskDateRange = (
  task: Task,
  dayStartHour: number,
): { recordDate: string; recordEndDate: string } => {
  const isSpanTask = task.dateMode === 'range' || task.dateMode === 'progress';
  const recordDate = isSpanTask
    ? (task.startDate || task.planDate || toLocalDateKey(task.createdAt, dayStartHour))
    : (task.planDate || task.startDate || toLocalDateKey(task.createdAt, dayStartHour));
  const rawEndDate = typeof task.endDate === 'string' ? task.endDate.trim() : '';
  const recordEndDate =
    isSpanTask && PURE_DATE_RE.test(rawEndDate) && (!recordDate || rawEndDate >= recordDate)
      ? rawEndDate
      : recordDate;
  return { recordDate, recordEndDate };
};

const collectRecordCandidates = (
  data: Partial<DBData>,
  targetSourceTypes: ReadonlySet<FtsRecordSourceType> | null = null,
): RecordDocCandidate[] => {
  const docs: RecordDocCandidate[] = [];
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;

  if (!targetSourceTypes || targetSourceTypes.has('journal')) {
    for (const [dateKey, journal] of Object.entries(data.journals ?? {})) {
      if (!journal) continue;
      const rawText = extractJournalRawText(journal);
      if (rawText.length === 0) continue;
      const recordDate = journal.date || dateKey;
      const title = journal.mood ? `日记 ${recordDate} (${journal.mood})` : `日记 ${recordDate}`;
      docs.push({
        recordKey: `journal:${recordDate}`,
        sourceType: 'journal',
        recordDate,
        recordEndDate: recordDate,
        title,
        rawText,
        contentHash: sha256(['journal', recordDate, title, rawText]),
      });
    }
  }

  if (!targetSourceTypes || targetSourceTypes.has('task')) {
    for (const task of data.tasks ?? []) {
      if (!task || task.deletedAt) continue;
      const rawText = extractTaskRawText(task);
      if (rawText.length === 0) continue;
      const { recordDate, recordEndDate } = resolveTaskDateRange(task, dayStartHour);
      const title = task.title ?? '';
      docs.push({
        recordKey: `task:${task.id}`,
        sourceType: 'task',
        recordDate,
        recordEndDate,
        title,
        rawText,
        contentHash:
          recordEndDate !== recordDate
            ? sha256(['task', recordDate, recordEndDate, title, rawText])
            : sha256(['task', recordDate, title, rawText]),
      });
    }
  }

  if (!targetSourceTypes || targetSourceTypes.has('weeklyReview')) {
    for (const review of data.weeklyReviews ?? []) {
      if (!review || review.deletedAt) continue;
      const rawText = extractWeeklyReviewRawText(review);
      if (rawText.length === 0) continue;
      const recordDate = review.startDate ?? '';
      const recordEndDate = review.endDate || recordDate;
      const title = `周复盘 ${review.startDate} ~ ${review.endDate}`;
      docs.push({
        recordKey: `weeklyReview:${review.id}`,
        sourceType: 'weeklyReview',
        recordDate,
        recordEndDate,
        title,
        rawText,
        contentHash: sha256(['weeklyReview', recordDate, recordEndDate, title, rawText]),
      });
    }
  }

  if (!targetSourceTypes || targetSourceTypes.has('reflectionLetter')) {
    for (const letter of data.reflectionLetters ?? []) {
      if (!letter || letter.deletedAt) continue;
      const rawText = extractReflectionLetterRawText(letter);
      if (rawText.length === 0) continue;
      const recordDate = letter.weekStart ?? '';
      const recordEndDate = letter.weekEnd || recordDate;
      const title = `一周回顾信 ${letter.weekStart} ~ ${letter.weekEnd}`;
      docs.push({
        recordKey: `reflectionLetter:${letter.id}`,
        sourceType: 'reflectionLetter',
        recordDate,
        recordEndDate,
        title,
        rawText,
        contentHash: sha256(['reflectionLetter', recordDate, recordEndDate, title, rawText]),
      });
    }
  }

  return docs;
};

const finalizeRecordDoc = (candidate: RecordDocCandidate): PreparedRecordDoc => ({
  ...candidate,
  segmentedTitle: segmentForFtsIndex(candidate.title),
  segmentedText: segmentForFtsIndex(`${candidate.title}\n${candidate.rawText}`),
});

const buildExcerpt = (
  rawText: string,
  terms: readonly string[],
  fallbackText: string,
  maxLength = 160,
): string => {
  const compact = rawText.replace(/\s+/g, ' ').trim();
  const source = compact.length > 0 ? compact : fallbackText.replace(/\s+/g, ' ').trim();
  if (source.length === 0) return '';
  if (source.length <= maxLength) return source;

  const lower = source.toLowerCase();
  const sortedTerms = [...terms]
    .filter((term) => term.length > 0)
    .sort((left, right) => right.length - left.length);

  let matchIndex = -1;
  for (const term of sortedTerms) {
    const foundIndex = lower.indexOf(term.toLowerCase());
    if (foundIndex >= 0) {
      matchIndex = foundIndex;
      break;
    }
  }

  if (matchIndex < 0) {
    return `${source.slice(0, maxLength)}...`;
  }

  const start = Math.max(0, matchIndex - 40);
  const end = Math.min(source.length, start + maxLength);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < source.length ? '...' : '';
  return `${prefix}${source.slice(start, end)}${suffix}`;
};

const isSingleCharacterChineseQuery = (rawQuery: string): boolean =>
  SINGLE_HANZI_REGEX.test(rawQuery.trim());

const pickLikeTerms = (
  terms: readonly string[],
  preserveSingleCharTokens = false,
): string[] => {
  const longer = terms.filter((term) => term.length >= 2);
  if (preserveSingleCharTokens) {
    const singles = terms.filter((term) => term.length === 1);
    return [...longer.slice(0, 6), ...singles.slice(0, 4)];
  }
  if (longer.length > 0) return longer.slice(0, 6);
  return terms.slice(0, 4);
};

const extractLikeChunkTermGroups = (rawQuery: string): string[][] => {
  if (typeof rawQuery !== 'string') return [];
  const sanitized = rawQuery
    .slice(0, 2048)
    .replaceAll('\0', ' ')
    .replace(FTS5_RESERVED_SYMBOLS_REGEX, ' ');

  const groups: string[][] = [];
  for (const rawChunk of sanitized.split(/\s+/)) {
    if (groups.length >= MAX_LIKE_CHUNKS) break;
    const chunk = rawChunk.trim();
    if (!chunk) {
      continue;
    }

    const extracted = extractFallbackSearchTerms(chunk);
    const terms = extracted.length > 0 ? extracted : tokenizeForSearch(chunk);
    if (terms.length === 0) {
      continue;
    }

    const picked = pickLikeTerms(terms);
    if (picked.length > 0) {
      groups.push(picked);
    }
  }

  return groups;
};

const buildAndLikeWhereClause = (
  chunkGroups: readonly (readonly string[])[],
  columns: readonly string[],
): { clause: string; params: string[] } | null => {
  if (chunkGroups.length === 0 || columns.length === 0) return null;
  const andParts: string[] = [];
  const params: string[] = [];

  for (const groupTerms of chunkGroups) {
    const orParts: string[] = [];
    for (const term of groupTerms) {
      const pattern = `%${escapeLikePattern(term)}%`;
      const colChecks = columns.map((col) => `${col} LIKE ? ESCAPE '\\'`).join(' OR ');
      orParts.push(`(${colChecks})`);
      for (let i = 0; i < columns.length; i += 1) {
        params.push(pattern);
      }
    }
    if (orParts.length > 0) {
      andParts.push(orParts.length === 1 ? orParts[0]! : `(${orParts.join(' OR ')})`);
    }
  }

  if (andParts.length === 0) return null;
  return {
    clause: andParts.length === 1 ? andParts[0]! : `(${andParts.join(' AND ')})`,
    params,
  };
};

const buildOrLikeWhereClause = (
  terms: readonly string[],
  columns: readonly string[],
): { clause: string; params: string[] } | null => {
  if (terms.length === 0) return null;
  return buildAndLikeWhereClause([terms], columns);
};

const normalizeFtsRankScore = (rankScore: number | undefined): number => {
  if (typeof rankScore !== 'number' || !Number.isFinite(rankScore)) return 0.5;
  const magnitude = Math.max(0, -rankScore);
  // 保持严格单调：-bm25 越大，结果越接近 1
  return magnitude > 0 ? magnitude : 0.05;
};

const readEntityRawTextFallback = (
  db: Database.Database,
  recordKey: string,
): string | null => {
  const separator = recordKey.indexOf(':');
  if (separator <= 0) return null;
  const sourceType = recordKey.slice(0, separator);
  const keyId = recordKey.slice(separator + 1);
  if (keyId.length === 0) return null;

  try {
    if (sourceType === 'journal') {
      const row = db
        .prepare('SELECT payload FROM "journals" WHERE date = ?')
        .get(keyId) as { payload: string } | undefined;
      if (!row) return null;
      return extractJournalRawText(JSON.parse(row.payload) as DailyJournal);
    }

    const tableMap: Record<string, string> = {
      task: 'tasks',
      weeklyReview: 'weeklyReviews',
      reflectionLetter: 'reflectionLetters',
    };
    const tableName = tableMap[sourceType];
    if (!tableName) return null;

    const row = db
      .prepare(`SELECT payload FROM "${tableName}" WHERE ext_id = ?`)
      .get(keyId) as { payload: string } | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.payload) as unknown;
    if (sourceType === 'task') return extractTaskRawText(parsed as Task);
    if (sourceType === 'weeklyReview') return extractWeeklyReviewRawText(parsed as WeeklyReview);
    return extractReflectionLetterRawText(parsed as ReflectionLetter);
  } catch {
    return null;
  }
};

export interface FtsNoteRawFallback {
  content: string;
  tags: string[];
}

export interface FtsIndexRepository {
  syncRecordsFromSnapshot: (
    data: Partial<DBData>,
    options?: { collections?: ReadonlySet<keyof DBData> },
  ) => FtsSyncStats;
  upsertNoteIndex: (input: FtsNoteIndexInput) => { action: 'inserted' | 'updated' | 'skipped' };
  removeNoteIndex: (notePath: string) => boolean;
  syncNotesBatch: (notes: readonly FtsNoteIndexInput[]) => FtsSyncStats;
  searchRecords: (options: FtsRecordSearchOptions) => FtsRecordSearchResult[];
  searchNotes: (options: FtsNoteSearchOptions) => FtsNoteSearchResult[];
  setNoteRawFallback: (reader: ((notePath: string) => FtsNoteRawFallback | null) | null) => void;
  setNoteListFallback: (reader: (() => readonly FtsNoteIndexInput[]) | null) => void;
}

const sharedFtsRepoByDb = new WeakMap<Database.Database, FtsIndexRepository>();

export const getSharedFtsIndexRepository = (db: Database.Database): FtsIndexRepository => {
  const existing = sharedFtsRepoByDb.get(db);
  if (existing) {
    return existing;
  }
  const created = createFtsIndexRepository(db);
  sharedFtsRepoByDb.set(db, created);
  return created;
};

export const createFtsIndexRepository = (db: Database.Database): FtsIndexRepository => {
  const recordRawCache = new Map<string, string>();
  const noteRawCache = new Map<string, { content: string; tags: string[] }>();
  let noteRawFallbackReader: ((notePath: string) => FtsNoteRawFallback | null) | null = null;
  let noteListFallbackReader: (() => readonly FtsNoteIndexInput[]) | null = null;

  const hasTableColumn = (tableName: string, columnName: string): boolean | null => {
    try {
      const cols = db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>;
      if (cols.length === 0) return null;
      return cols.some((col) => col.name === columnName);
    } catch {
      return null;
    }
  };
  let recordsHasSegmentedTitleCache: boolean | null = null;
  let notesHasSegmentedTitleCache: boolean | null = null;
  let notesHasTagsJsonCache: boolean | null = null;
  const getRecordsHasSegmentedTitle = (): boolean => {
    if (recordsHasSegmentedTitleCache === null) {
      recordsHasSegmentedTitleCache = hasTableColumn('fts_records', 'segmented_title');
    }
    return recordsHasSegmentedTitleCache === true;
  };
  const getNotesHasSegmentedTitle = (): boolean => {
    if (notesHasSegmentedTitleCache === null) {
      notesHasSegmentedTitleCache = hasTableColumn('fts_notes', 'segmented_title');
    }
    return notesHasSegmentedTitleCache === true;
  };
  const getNotesHasTagsJson = (): boolean => {
    if (notesHasTagsJsonCache === null) {
      notesHasTagsJsonCache = hasTableColumn('fts_notes', 'tags_json');
    }
    return notesHasTagsJsonCache === true;
  };

  let recordRangesAvailableCache: boolean | null = null;
  let upsertRecordRangeStmtCache: Database.Statement | null = null;
  let deleteRecordRangeStmtCache: Database.Statement | null = null;

  const ensureRecordRangesTable = (): boolean => {
    if (recordRangesAvailableCache === true) {
      return true;
    }
    try {
      const exists = Boolean(
        db
          .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fts_record_ranges' LIMIT 1`)
          .get(),
      );
      if (exists) {
        recordRangesAvailableCache = true;
        return true;
      }
      if (db.readonly) {
        recordRangesAvailableCache = false;
        return false;
      }
      db.prepare(`
        CREATE TABLE IF NOT EXISTS "fts_record_ranges" (
          record_key TEXT PRIMARY KEY,
          source_type TEXT NOT NULL,
          record_date TEXT NOT NULL,
          record_end_date TEXT NOT NULL
        )
      `).run();
      const upsertStmt = db.prepare(`
        INSERT OR REPLACE INTO "fts_record_ranges" (
          record_key, source_type, record_date, record_end_date
        ) VALUES (?, ?, ?, ?)
      `);
      // 平滑回填既有老库中跨日任务、周复盘与回顾信的区间终点，避免未再次 sync 前后半段漏查。
      const backfill = db.transaction(() => {
        if (tableExists('tasks')) {
          let dayStartHour = 0;
          if (tableExists('settings_kv')) {
            try {
              const scheduleRow = db
                .prepare(`SELECT value FROM "settings_kv" WHERE key = 'schedule'`)
                .get() as { value: string } | undefined;
              if (scheduleRow) {
                const parsedSchedule = JSON.parse(scheduleRow.value) as { dayStartHour?: unknown };
                if (typeof parsedSchedule?.dayStartHour === 'number') {
                  dayStartHour = parsedSchedule.dayStartHour;
                }
              }
            } catch {
              // ignore malformed settings_kv row during backfill
            }
          }
          const rows = db.prepare('SELECT payload FROM "tasks"').all() as Array<{ payload: string }>;
          for (const row of rows) {
            try {
              const task = JSON.parse(row.payload) as Task;
              if (!task || task.deletedAt || !task.id) continue;
              const { recordDate, recordEndDate } = resolveTaskDateRange(task, dayStartHour);
              if (recordEndDate && recordEndDate !== recordDate) {
                upsertStmt.run(`task:${task.id}`, 'task', recordDate, recordEndDate);
              }
            } catch {
              // ignore malformed payload during backfill
            }
          }
        }
        if (tableExists('weeklyReviews')) {
          const rows = db.prepare('SELECT payload FROM "weeklyReviews"').all() as Array<{ payload: string }>;
          for (const row of rows) {
            try {
              const review = JSON.parse(row.payload) as WeeklyReview;
              if (!review || review.deletedAt || !review.id) continue;
              const startDate = review.startDate ?? '';
              const endDate = review.endDate || startDate;
              upsertStmt.run(`weeklyReview:${review.id}`, 'weeklyReview', startDate, endDate);
            } catch {
              // ignore malformed payload during backfill
            }
          }
        }
        if (tableExists('reflectionLetters')) {
          const rows = db.prepare('SELECT payload FROM "reflectionLetters"').all() as Array<{ payload: string }>;
          for (const row of rows) {
            try {
              const letter = JSON.parse(row.payload) as ReflectionLetter;
              if (!letter || letter.deletedAt || !letter.id) continue;
              const startDate = letter.weekStart ?? '';
              const endDate = letter.weekEnd || startDate;
              upsertStmt.run(`reflectionLetter:${letter.id}`, 'reflectionLetter', startDate, endDate);
            } catch {
              // ignore malformed payload during backfill
            }
          }
        }
      });
      backfill();
      recordRangesAvailableCache = true;
      return true;
    } catch {
      recordRangesAvailableCache = false;
      return false;
    }
  };

  const getUpsertRecordRangeStmt = (): Database.Statement => {
    if (!upsertRecordRangeStmtCache) {
      upsertRecordRangeStmtCache = db.prepare(`
        INSERT OR REPLACE INTO "fts_record_ranges" (
          record_key, source_type, record_date, record_end_date
        ) VALUES (?, ?, ?, ?)
      `);
    }
    return upsertRecordRangeStmtCache;
  };

  const getDeleteRecordRangeStmt = (): Database.Statement => {
    if (!deleteRecordRangeStmtCache) {
      deleteRecordRangeStmtCache = db.prepare(
        'DELETE FROM "fts_record_ranges" WHERE record_key = ?',
      );
    }
    return deleteRecordRangeStmtCache;
  };

  let selectExistingRecordsStmtCache: Database.Statement | null = null;
  let deleteRecordByRowIdStmtCache: Database.Statement | null = null;
  let insertRecordStmtCache: Database.Statement | null = null;
  let insertRecordStmtWithSegTitle: boolean | null = null;
  const getSelectExistingRecordsStmt = (): Database.Statement => {
    if (!selectExistingRecordsStmtCache) {
      selectExistingRecordsStmtCache = db.prepare(
        'SELECT rowid, record_key, content_hash FROM "fts_records"',
      );
    }
    return selectExistingRecordsStmtCache;
  };
  const getDeleteRecordByRowIdStmt = (): Database.Statement => {
    if (!deleteRecordByRowIdStmtCache) {
      deleteRecordByRowIdStmtCache = db.prepare('DELETE FROM "fts_records" WHERE rowid = ?');
    }
    return deleteRecordByRowIdStmtCache;
  };
  const runInsertRecord = (doc: PreparedRecordDoc) => {
    const withSegTitle = getRecordsHasSegmentedTitle();
    if (!insertRecordStmtCache || insertRecordStmtWithSegTitle !== withSegTitle) {
      insertRecordStmtWithSegTitle = withSegTitle;
      insertRecordStmtCache = db.prepare(
        withSegTitle
          ? `
    INSERT INTO "fts_records" (
      record_key, source_type, record_date, content_hash, title, segmented_title, segmented_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `
          : `
    INSERT INTO "fts_records" (
      record_key, source_type, record_date, content_hash, title, segmented_text
    ) VALUES (?, ?, ?, ?, ?, ?)
  `,
      );
    }
    if (withSegTitle) {
      insertRecordStmtCache.run(
        doc.recordKey,
        doc.sourceType,
        doc.recordDate,
        doc.contentHash,
        doc.title,
        doc.segmentedTitle,
        doc.segmentedText,
      );
      return;
    }
    insertRecordStmtCache.run(
      doc.recordKey,
      doc.sourceType,
      doc.recordDate,
      doc.contentHash,
      doc.title,
      doc.segmentedText,
    );
  };

  let selectExistingNotesStmtCache: Database.Statement | null = null;
  let selectNoteByPathStmtCache: Database.Statement | null = null;
  let deleteNoteByRowIdStmtCache: Database.Statement | null = null;
  let insertNoteStmtCache: Database.Statement | null = null;
  let insertNoteSchemaKey: string | null = null;
  const getSelectExistingNotesStmt = (): Database.Statement => {
    if (!selectExistingNotesStmtCache) {
      selectExistingNotesStmtCache = db.prepare(
        'SELECT rowid, note_path, content_hash FROM "fts_notes"',
      );
    }
    return selectExistingNotesStmtCache;
  };
  const getSelectNoteByPathStmt = (): Database.Statement => {
    if (!selectNoteByPathStmtCache) {
      selectNoteByPathStmtCache = db.prepare(
        'SELECT rowid, content_hash FROM "fts_notes" WHERE note_path = ?',
      );
    }
    return selectNoteByPathStmtCache;
  };
  const getDeleteNoteByRowIdStmt = (): Database.Statement => {
    if (!deleteNoteByRowIdStmtCache) {
      deleteNoteByRowIdStmtCache = db.prepare('DELETE FROM "fts_notes" WHERE rowid = ?');
    }
    return deleteNoteByRowIdStmtCache;
  };
  const runInsertNote = (doc: PreparedNoteDoc) => {
    const hasSegTitle = getNotesHasSegmentedTitle();
    const hasTagsJson = getNotesHasTagsJson();
    const schemaKey = `${hasSegTitle ? 1 : 0}:${hasTagsJson ? 1 : 0}`;
    if (!insertNoteStmtCache || insertNoteSchemaKey !== schemaKey) {
      insertNoteSchemaKey = schemaKey;
      const insertNoteSql = (() => {
        if (hasSegTitle && hasTagsJson) {
          return `
    INSERT INTO "fts_notes" (
      note_path, content_hash, title, segmented_title, segmented_text, tags_text, tags_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
        }
        if (hasSegTitle) {
          return `
    INSERT INTO "fts_notes" (
      note_path, content_hash, title, segmented_title, segmented_text, tags_text
    ) VALUES (?, ?, ?, ?, ?, ?)
  `;
        }
        if (hasTagsJson) {
          return `
    INSERT INTO "fts_notes" (
      note_path, content_hash, title, segmented_text, tags_text, tags_json
    ) VALUES (?, ?, ?, ?, ?, ?)
  `;
        }
        return `
    INSERT INTO "fts_notes" (
      note_path, content_hash, title, segmented_text, tags_text
    ) VALUES (?, ?, ?, ?, ?)
  `;
      })();
      insertNoteStmtCache = db.prepare(insertNoteSql);
    }
    if (hasSegTitle && hasTagsJson) {
      insertNoteStmtCache.run(
        doc.notePath,
        doc.contentHash,
        doc.title,
        doc.segmentedTitle,
        doc.segmentedText,
        doc.tagsText,
        doc.tagsJson,
      );
      return;
    }
    if (hasSegTitle) {
      insertNoteStmtCache.run(
        doc.notePath,
        doc.contentHash,
        doc.title,
        doc.segmentedTitle,
        doc.segmentedText,
        doc.tagsText,
      );
      return;
    }
    if (hasTagsJson) {
      insertNoteStmtCache.run(
        doc.notePath,
        doc.contentHash,
        doc.title,
        doc.segmentedText,
        doc.tagsText,
        doc.tagsJson,
      );
      return;
    }
    insertNoteStmtCache.run(
      doc.notePath,
      doc.contentHash,
      doc.title,
      doc.segmentedText,
      doc.tagsText,
    );
  };

  const buildNoteCandidate = (input: FtsNoteIndexInput): NoteDocCandidate => {
    const normalizedTags = (input.tags ?? [])
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
    const title = input.title.trim();
    const content = input.content ?? '';
    return {
      notePath: input.notePath,
      title,
      content,
      tags: normalizedTags,
      tagsJson: JSON.stringify(normalizedTags),
      contentHash: sha256([title, content, normalizedTags]),
    };
  };

  const finalizeNoteDoc = (candidate: NoteDocCandidate): PreparedNoteDoc => ({
    ...candidate,
    segmentedTitle: segmentForFtsIndex(candidate.title),
    segmentedText: segmentForFtsIndex(`${candidate.title}\n${candidate.content}`),
    tagsText: segmentForFtsIndex(candidate.tags.join(' ')),
  });

  const syncRecordsFromSnapshot = (
    data: Partial<DBData>,
    options?: { collections?: ReadonlySet<keyof DBData> },
  ): FtsSyncStats => {
    const targetSourceTypes = resolveTargetSourceTypes(options?.collections);
    if (targetSourceTypes && targetSourceTypes.size === 0) {
      return { inserted: 0, updated: 0, skipped: 0, deleted: 0 };
    }

    const rawCandidates = collectRecordCandidates(data, targetSourceTypes);
    const dedupedByKey = new Map<string, RecordDocCandidate>();
    for (const candidate of rawCandidates) {
      dedupedByKey.set(candidate.recordKey, candidate);
    }
    const candidates = [...dedupedByKey.values()];

    const runSync = db.transaction((): FtsSyncStats => {
      const existingRows = targetSourceTypes
        ? (() => {
            const sourceTypes = [...targetSourceTypes];
            const placeholders = sourceTypes.map(() => '?').join(', ');
            return (
              db
                .prepare(
                  `SELECT rowid, record_key, content_hash, source_type FROM "fts_records" WHERE source_type IN (${placeholders})`,
                )
                .all(...sourceTypes) as Array<ExistingRecordRow & { source_type: FtsRecordSourceType }>
            ).filter((row) => targetSourceTypes.has(row.source_type));
          })()
        : (getSelectExistingRecordsStmt().all() as ExistingRecordRow[]);
      const existingByKey = new Map<string, ExistingRecordRow[]>();
      for (const row of existingRows) {
        const list = existingByKey.get(row.record_key);
        if (list) {
          list.push(row);
        } else {
          existingByKey.set(row.record_key, [row]);
        }
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let deleted = 0;
      const hasRangesTable = ensureRecordRangesTable();

      for (const candidate of candidates) {
        setLruCacheEntry(recordRawCache, candidate.recordKey, candidate.rawText);
        const existingList = existingByKey.get(candidate.recordKey);

        if (existingList && existingList.length > 0) {
          existingByKey.delete(candidate.recordKey);
          if (existingList.length === 1 && existingList[0]!.content_hash === candidate.contentHash) {
            if (hasRangesTable && !db.readonly) {
              getUpsertRecordRangeStmt().run(
                candidate.recordKey,
                candidate.sourceType,
                candidate.recordDate,
                candidate.recordEndDate,
              );
            }
            skipped += 1;
            continue;
          }
          for (const existingRow of existingList) {
            getDeleteRecordByRowIdStmt().run(existingRow.rowid);
          }
          runInsertRecord(finalizeRecordDoc(candidate));
          if (hasRangesTable && !db.readonly) {
            getUpsertRecordRangeStmt().run(
              candidate.recordKey,
              candidate.sourceType,
              candidate.recordDate,
              candidate.recordEndDate,
            );
          }
          updated += 1;
        } else {
          runInsertRecord(finalizeRecordDoc(candidate));
          if (hasRangesTable && !db.readonly) {
            getUpsertRecordRangeStmt().run(
              candidate.recordKey,
              candidate.sourceType,
              candidate.recordDate,
              candidate.recordEndDate,
            );
          }
          inserted += 1;
        }
      }

      for (const [staleKey, staleRows] of existingByKey) {
        for (const staleRow of staleRows) {
          getDeleteRecordByRowIdStmt().run(staleRow.rowid);
          deleted += 1;
        }
        if (hasRangesTable && !db.readonly) {
          getDeleteRecordRangeStmt().run(staleKey);
        }
        recordRawCache.delete(staleKey);
      }

      // LIFE-11: 同步收尾清理 fts_record_ranges 中已无对应有效记录的孤立区间行（全量同步对齐 fts_records，增量同步按目标 source_type 清理）。
      if (hasRangesTable && !db.readonly) {
        if (targetSourceTypes) {
          const sourceTypes = [...targetSourceTypes];
          if (sourceTypes.length > 0) {
            const placeholders = sourceTypes.map(() => '?').join(', ');
            const rangeRows = db
              .prepare(
                `SELECT record_key FROM "fts_record_ranges" WHERE source_type IN (${placeholders})`,
              )
              .all(...sourceTypes) as Array<{ record_key: string }>;
            for (const rangeRow of rangeRows) {
              if (!dedupedByKey.has(rangeRow.record_key)) {
                getDeleteRecordRangeStmt().run(rangeRow.record_key);
              }
            }
          }
        } else {
          db.prepare(
            'DELETE FROM "fts_record_ranges" WHERE record_key NOT IN (SELECT record_key FROM "fts_records")',
          ).run();
        }
      }

      return { inserted, updated, skipped, deleted };
    });

    return runSync();
  };

  const upsertNoteIndex = (
    input: FtsNoteIndexInput,
  ): { action: 'inserted' | 'updated' | 'skipped' } => {
    const candidate = buildNoteCandidate(input);
    const runUpsert = db.transaction((): { action: 'inserted' | 'updated' | 'skipped' } => {
      setLruCacheEntry(noteRawCache, candidate.notePath, {
        content: candidate.content,
        tags: candidate.tags,
      });
      const existing = getSelectNoteByPathStmt().all(candidate.notePath) as Array<{
        rowid: number;
        content_hash: string;
      }>;

      if (existing.length === 1 && existing[0]!.content_hash === candidate.contentHash) {
        return { action: 'skipped' };
      }

      const doc = finalizeNoteDoc(candidate);
      if (existing.length > 0) {
        for (const row of existing) {
          getDeleteNoteByRowIdStmt().run(row.rowid);
        }
        runInsertNote(doc);
        return { action: 'updated' };
      }

      runInsertNote(doc);
      return { action: 'inserted' };
    });

    return runUpsert();
  };

  const removeNoteIndex = (notePath: string): boolean => {
    const runDelete = db.transaction((): boolean => {
      noteRawCache.delete(notePath);
      const existing = getSelectNoteByPathStmt().all(notePath) as Array<{ rowid: number }>;
      if (existing.length === 0) return false;
      for (const row of existing) {
        getDeleteNoteByRowIdStmt().run(row.rowid);
      }
      return true;
    });

    return runDelete();
  };

  const syncNotesBatch = (notes: readonly FtsNoteIndexInput[]): FtsSyncStats => {
    const dedupedByPath = new Map<string, NoteDocCandidate>();
    for (const note of notes) {
      const candidate = buildNoteCandidate(note);
      dedupedByPath.set(candidate.notePath, candidate);
    }
    const candidates = [...dedupedByPath.values()];

    const runBatch = db.transaction((): FtsSyncStats => {
      const existingRows = getSelectExistingNotesStmt().all() as ExistingNoteRow[];
      const existingByPath = new Map<string, ExistingNoteRow[]>();
      for (const row of existingRows) {
        const list = existingByPath.get(row.note_path);
        if (list) {
          list.push(row);
        } else {
          existingByPath.set(row.note_path, [row]);
        }
      }

      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let deleted = 0;

      for (const candidate of candidates) {
        setLruCacheEntry(noteRawCache, candidate.notePath, {
          content: candidate.content,
          tags: candidate.tags,
        });
        const existingList = existingByPath.get(candidate.notePath);

        if (existingList && existingList.length > 0) {
          existingByPath.delete(candidate.notePath);
          if (existingList.length === 1 && existingList[0]!.content_hash === candidate.contentHash) {
            skipped += 1;
            continue;
          }
          for (const existingRow of existingList) {
            getDeleteNoteByRowIdStmt().run(existingRow.rowid);
          }
          runInsertNote(finalizeNoteDoc(candidate));
          updated += 1;
        } else {
          runInsertNote(finalizeNoteDoc(candidate));
          inserted += 1;
        }
      }

      for (const [stalePath, staleRows] of existingByPath) {
        for (const staleRow of staleRows) {
          getDeleteNoteByRowIdStmt().run(staleRow.rowid);
          deleted += 1;
        }
        noteRawCache.delete(stalePath);
      }

      return { inserted, updated, skipped, deleted };
    });

    return runBatch();
  };

  const resolveRecordExcerpt = (row: FtsRecordQueryRow, terms: readonly string[]): string => {
    const cached = getLruCacheEntry(recordRawCache, row.record_key);
    const rawText = cached ?? readEntityRawTextFallback(db, row.record_key) ?? '';
    return buildExcerpt(rawText, terms, row.segmented_text || row.title);
  };

  const parseTagsJson = (raw: string | null | undefined): string[] | null => {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return null;
      return parsed.filter(
        (tag): tag is string => typeof tag === 'string' && tag.trim().length > 0,
      );
    } catch {
      return null;
    }
  };

  const resolveNotePresentation = (
    row: FtsNoteQueryRow,
    terms: readonly string[],
  ): { excerpt: string; tags: string[] } => {
    let cached = getLruCacheEntry(noteRawCache, row.note_path);
    if (!cached && noteRawFallbackReader) {
      try {
        const fallback = noteRawFallbackReader(row.note_path);
        if (fallback) {
          cached = fallback;
          setLruCacheEntry(noteRawCache, row.note_path, fallback);
        }
      } catch {
        // Ignore fallback read failure and degrade gracefully below.
      }
    }
    const rawContent = cached?.content ?? '';
    const tagsFromJson = parseTagsJson(row.tags_json);
    const tags =
      cached?.tags
      ?? tagsFromJson
      ?? (row.tags_text ? row.tags_text.split(/\s+/).filter((tag) => tag.length > 0) : []);
    return {
      excerpt: buildExcerpt(rawContent, terms, row.segmented_text || row.title),
      tags,
    };
  };

  const buildRecordFilterClauses = (
    options: FtsRecordSearchOptions,
  ): { clauses: string[]; params: unknown[] } => {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0) {
      const placeholders = options.sourceTypes.map(() => '?').join(', ');
      clauses.push(`source_type IN (${placeholders})`);
      params.push(...options.sourceTypes);
    }

    const hasRangesTable = ensureRecordRangesTable();
    if (typeof options.startDate === 'string' && options.startDate.trim().length > 0) {
      if (hasRangesTable) {
        const endExpr = `COALESCE((SELECT r.record_end_date FROM "fts_record_ranges" AS r WHERE r.record_key = fts_records.record_key AND r.record_end_date != ''), fts_records.record_date)`;
        clauses.push(`${endExpr} != '' AND ${endExpr} >= ?`);
      } else {
        clauses.push(`record_date != '' AND record_date >= ?`);
      }
      params.push(options.startDate.trim());
    }

    if (typeof options.endDate === 'string' && options.endDate.trim().length > 0) {
      clauses.push(`record_date != '' AND record_date <= ?`);
      params.push(options.endDate.trim());
    }

    return { clauses, params };
  };

  const tableExists = (tableName: string): boolean => {
    try {
      const row = db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
        .get(tableName);
      return Boolean(row);
    } catch {
      return false;
    }
  };

  const isPopulatedRecordSourceTable = (tableName: string): boolean => {
    if (!tableExists(tableName)) return false;
    try {
      return Boolean(db.prepare(`SELECT 1 FROM "${tableName}" LIMIT 1`).get());
    } catch {
      return false;
    }
  };

  const hasAnyPopulatedRecordSourceTable = (): boolean =>
    isPopulatedRecordSourceTable('journals')
    || isPopulatedRecordSourceTable('tasks')
    || isPopulatedRecordSourceTable('weeklyReviews')
    || isPopulatedRecordSourceTable('reflectionLetters');

  const matchesFallbackTerms = (
    searchableText: string,
    requireAllTerms: boolean,
    fallbackTerms: readonly string[],
    likeChunkGroups: readonly (readonly string[])[],
  ): boolean => {
    const haystack = searchableText.toLowerCase();
    if (requireAllTerms) {
      if (likeChunkGroups.length === 0) return false;
      return likeChunkGroups.every((group) =>
        group.some((term) => haystack.includes(term.toLowerCase())),
      );
    }
    const terms = pickLikeTerms(fallbackTerms, true);
    if (terms.length === 0) return false;
    return terms.some((term) => haystack.includes(term.toLowerCase()));
  };

  const searchRecordsFromSourceTables = (
    options: FtsRecordSearchOptions,
    requireAllTerms: boolean,
    fallbackTerms: readonly string[],
    likeChunkGroups: readonly (readonly string[])[],
    seenKeys: ReadonlySet<string>,
    limit: number,
  ): FtsRecordSearchResult[] => {
    const allowedTypes =
      Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0
        ? new Set<FtsRecordSourceType>(options.sourceTypes)
        : null;
    const startDate =
      typeof options.startDate === 'string' && options.startDate.trim().length > 0
        ? options.startDate.trim()
        : null;
    const endDate =
      typeof options.endDate === 'string' && options.endDate.trim().length > 0
        ? options.endDate.trim()
        : null;

    const matchesDateFilter = (recordDate: string, recordEndDate = recordDate): boolean => {
      const effectiveEnd = recordEndDate || recordDate;
      if (startDate && (!effectiveEnd || effectiveEnd < startDate)) return false;
      if (endDate && (!recordDate || recordDate > endDate)) return false;
      return true;
    };

    const candidates: FtsRecordSearchResult[] = [];
    const localSeen = new Set<string>(seenKeys);

    const pushCandidate = (
      recordKey: string,
      sourceType: FtsRecordSourceType,
      recordDate: string,
      title: string,
      rawText: string,
      recordEndDate = recordDate,
    ): void => {
      if (localSeen.has(recordKey)) return;
      if (!matchesDateFilter(recordDate, recordEndDate)) return;
      if (!matchesFallbackTerms(`${title}\n${rawText}`, requireAllTerms, fallbackTerms, likeChunkGroups)) {
        return;
      }
      localSeen.add(recordKey);
      candidates.push({
        recordKey,
        sourceType,
        recordDate,
        title,
        excerpt: buildExcerpt(rawText, fallbackTerms, title),
        score: LIKE_FALLBACK_SCORE,
        matchSource: 'like',
      });
    };

    if ((!allowedTypes || allowedTypes.has('journal')) && tableExists('journals')) {
      try {
        const rows = db.prepare('SELECT date, payload FROM "journals"').all() as Array<{
          date: string;
          payload: string;
        }>;
        for (const row of rows) {
          try {
            const journal = JSON.parse(row.payload) as DailyJournal;
            if (!journal) continue;
            const rawText = extractJournalRawText(journal);
            if (rawText.length === 0) continue;
            const recordDate = journal.date || row.date;
            const title = journal.mood ? `日记 ${recordDate} (${journal.mood})` : `日记 ${recordDate}`;
            pushCandidate(`journal:${recordDate}`, 'journal', recordDate, title, rawText);
          } catch {
            // Skip malformed row payload.
          }
        }
      } catch (err) {
        console.error('[FTS] Source table fallback failed for journals:', err);
      }
    }

    if ((!allowedTypes || allowedTypes.has('task')) && tableExists('tasks')) {
      let dayStartHour = 0;
      if (tableExists('settings_kv')) {
        try {
          const scheduleRow = db
            .prepare(`SELECT value FROM "settings_kv" WHERE key = 'schedule'`)
            .get() as { value: string } | undefined;
          if (scheduleRow) {
            const parsedSchedule = JSON.parse(scheduleRow.value) as { dayStartHour?: unknown };
            if (typeof parsedSchedule?.dayStartHour === 'number') {
              dayStartHour = parsedSchedule.dayStartHour;
            }
          }
        } catch {
          // Ignore malformed settings_kv row.
        }
      }
      try {
        const rows = db.prepare('SELECT payload FROM "tasks"').all() as Array<{ payload: string }>;
        for (const row of rows) {
          try {
            const task = JSON.parse(row.payload) as Task;
            if (!task || task.deletedAt) continue;
            const rawText = extractTaskRawText(task);
            if (rawText.length === 0) continue;
            const { recordDate, recordEndDate } = resolveTaskDateRange(task, dayStartHour);
            const title = task.title ?? '';
            pushCandidate(`task:${task.id}`, 'task', recordDate, title, rawText, recordEndDate);
          } catch {
            // Skip malformed row payload.
          }
        }
      } catch (err) {
        console.error('[FTS] Source table fallback failed for tasks:', err);
      }
    }

    if ((!allowedTypes || allowedTypes.has('weeklyReview')) && tableExists('weeklyReviews')) {
      try {
        const rows = db.prepare('SELECT payload FROM "weeklyReviews"').all() as Array<{
          payload: string;
        }>;
        for (const row of rows) {
          try {
            const review = JSON.parse(row.payload) as WeeklyReview;
            if (!review || review.deletedAt) continue;
            const rawText = extractWeeklyReviewRawText(review);
            if (rawText.length === 0) continue;
            const recordDate = review.startDate ?? '';
            const recordEndDate = review.endDate || recordDate;
            const title = `周复盘 ${review.startDate} ~ ${review.endDate}`;
            pushCandidate(`weeklyReview:${review.id}`, 'weeklyReview', recordDate, title, rawText, recordEndDate);
          } catch {
            // Skip malformed row payload.
          }
        }
      } catch (err) {
        console.error('[FTS] Source table fallback failed for weeklyReviews:', err);
      }
    }

    if ((!allowedTypes || allowedTypes.has('reflectionLetter')) && tableExists('reflectionLetters')) {
      try {
        const rows = db.prepare('SELECT payload FROM "reflectionLetters"').all() as Array<{
          payload: string;
        }>;
        for (const row of rows) {
          try {
            const letter = JSON.parse(row.payload) as ReflectionLetter;
            if (!letter || letter.deletedAt) continue;
            const rawText = extractReflectionLetterRawText(letter);
            if (rawText.length === 0) continue;
            const recordDate = letter.weekStart ?? '';
            const recordEndDate = letter.weekEnd || recordDate;
            const title = `一周回顾信 ${letter.weekStart} ~ ${letter.weekEnd}`;
            pushCandidate(
              `reflectionLetter:${letter.id}`,
              'reflectionLetter',
              recordDate,
              title,
              rawText,
              recordEndDate,
            );
          } catch {
            // Skip malformed row payload.
          }
        }
      } catch (err) {
        console.error('[FTS] Source table fallback failed for reflectionLetters:', err);
      }
    }

    candidates.sort((left, right) => right.recordDate.localeCompare(left.recordDate));
    return candidates.slice(0, limit);
  };

  const searchNotesFromListFallback = (
    reader: () => readonly FtsNoteIndexInput[],
    requireAllTerms: boolean,
    fallbackTerms: readonly string[],
    likeChunkGroups: readonly (readonly string[])[],
    seenPaths: ReadonlySet<string>,
    limit: number,
  ): FtsNoteSearchResult[] | null => {
    let notes: readonly FtsNoteIndexInput[] = [];
    try {
      notes = reader();
    } catch {
      return null;
    }
    const matches: FtsNoteSearchResult[] = [];
    const sortedNotes = [...notes].sort((left, right) => left.notePath.localeCompare(right.notePath));
    for (const note of sortedNotes) {
      if (seenPaths.has(note.notePath)) continue;
      const tags = (note.tags ?? []).map((t) => t.trim()).filter((t) => t.length > 0);
      const title = note.title.trim();
      const content = note.content ?? '';
      const searchable = `${title}\n${content}\n${tags.join(' ')}`;
      if (!matchesFallbackTerms(searchable, requireAllTerms, fallbackTerms, likeChunkGroups)) {
        continue;
      }
      matches.push({
        notePath: note.notePath,
        title,
        excerpt: buildExcerpt(content, fallbackTerms, title),
        tags,
        score: LIKE_FALLBACK_SCORE,
        matchSource: 'like',
      });
      if (matches.length >= limit) break;
    }
    return matches;
  };

  const searchNotesFromCacheFallback = (
    requireAllTerms: boolean,
    fallbackTerms: readonly string[],
    likeChunkGroups: readonly (readonly string[])[],
    seenPaths: ReadonlySet<string>,
    limit: number,
  ): FtsNoteSearchResult[] => {
    const matches: FtsNoteSearchResult[] = [];
    const sortedEntries = [...noteRawCache.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    );
    for (const [notePath, cached] of sortedEntries) {
      if (seenPaths.has(notePath)) continue;
      let resolved = cached;
      if (!resolved && noteRawFallbackReader) {
        try {
          const fallback = noteRawFallbackReader(notePath);
          if (fallback) {
            resolved = fallback;
            setLruCacheEntry(noteRawCache, notePath, fallback);
          }
        } catch {
          // Ignore fallback read failure.
        }
      }
      if (!resolved) continue;
      const baseName = notePath.split(/[\\/]/).pop() ?? notePath;
      const title = baseName.replace(/\.[^.]+$/, '') || baseName;
      const searchable = `${title}\n${resolved.content}\n${resolved.tags.join(' ')}`;
      if (!matchesFallbackTerms(searchable, requireAllTerms, fallbackTerms, likeChunkGroups)) {
        continue;
      }
      matches.push({
        notePath,
        title,
        excerpt: buildExcerpt(resolved.content, fallbackTerms, title),
        tags: resolved.tags,
        score: LIKE_FALLBACK_SCORE,
        matchSource: 'like',
      });
      if (matches.length >= limit) break;
    }
    return matches;
  };

  const searchRecords = (options: FtsRecordSearchOptions): FtsRecordSearchResult[] => {
    const limit = clampLimit(options.limit);
    const requireAllTerms = options.requireAllTerms !== false;
    const termOperator = requireAllTerms ? 'AND' : 'OR';
    const ftsQuery = buildFtsMatchQuery(options.query, { termOperator });
    const fallbackTerms = extractFallbackSearchTerms(options.query);
    const likeChunkGroups = requireAllTerms ? extractLikeChunkTermGroups(options.query) : [];

    if (ftsQuery === null && fallbackTerms.length === 0 && likeChunkGroups.length === 0) {
      return [];
    }

    const { clauses: filterClauses, params: filterParams } = buildRecordFilterClauses(options);
    const results: FtsRecordSearchResult[] = [];
    const seenKeys = new Set<string>();

    let ftsFailed = false;
    if (ftsQuery !== null) {
      try {
        const whereParts = ['fts_records MATCH ?', ...filterClauses];
        const bm25Expr = getRecordsHasSegmentedTitle()
          ? 'bm25(fts_records, 0.0, 0.0, 0.0, 0.0, 0.0, 3.0, 1.0)'
          : 'bm25(fts_records, 0.0, 0.0, 0.0, 0.0, 3.0, 1.0)';
        const sql = `
          SELECT
            record_key,
            source_type,
            record_date,
            title,
            segmented_text,
            ${bm25Expr} AS rank_score
          FROM "fts_records"
          WHERE ${whereParts.join(' AND ')}
          ORDER BY rank_score ASC, record_date DESC
          LIMIT ?
        `;
        const rows = db
          .prepare(sql)
          .all(ftsQuery, ...filterParams, limit) as FtsRecordQueryRow[];

        for (const row of rows) {
          seenKeys.add(row.record_key);
          results.push({
            recordKey: row.record_key,
            sourceType: row.source_type,
            recordDate: row.record_date,
            title: row.title,
            excerpt: resolveRecordExcerpt(row, fallbackTerms),
            score: normalizeFtsRankScore(row.rank_score),
            matchSource: 'fts',
          });
        }
      } catch (err) {
        console.error('[FTS] searchRecords failed, falling back:', err);
        ftsFailed = true;
      }
    }

    const shouldRunLikeFallback = requireAllTerms
      ? likeChunkGroups.length > 0 &&
        (ftsFailed ||
          results.length === 0 ||
          (isSingleCharacterChineseQuery(options.query) && results.length < limit))
      : fallbackTerms.length > 0 &&
        (ftsFailed ||
          results.length === 0 ||
          (isSingleCharacterChineseQuery(options.query) && results.length < limit));

    if (shouldRunLikeFallback) {
      const remaining = limit - results.length;
      if (remaining > 0) {
        if (ftsFailed && hasAnyPopulatedRecordSourceTable()) {
          results.push(
            ...searchRecordsFromSourceTables(
              options,
              requireAllTerms,
              fallbackTerms,
              likeChunkGroups,
              seenKeys,
              remaining,
            ),
          );
        } else {
          const likeWhere = requireAllTerms
            ? buildAndLikeWhereClause(likeChunkGroups, ['title', 'segmented_text'])
            : buildOrLikeWhereClause(
                pickLikeTerms(fallbackTerms, true),
                ['title', 'segmented_text'],
              );
          if (likeWhere) {
            try {
              const whereParts = [likeWhere.clause, ...filterClauses];
              const sql = `
                SELECT record_key, source_type, record_date, title, segmented_text
                FROM "fts_records"
                WHERE ${whereParts.join(' AND ')}
                ORDER BY record_date DESC
                LIMIT ?
              `;
              const likeRows = db
                .prepare(sql)
                .all(...likeWhere.params, ...filterParams, limit) as FtsRecordQueryRow[];

              for (const row of likeRows) {
                if (seenKeys.has(row.record_key)) continue;
                seenKeys.add(row.record_key);
                results.push({
                  recordKey: row.record_key,
                  sourceType: row.source_type,
                  recordDate: row.record_date,
                  title: row.title,
                  excerpt: resolveRecordExcerpt(row, fallbackTerms),
                  score: LIKE_FALLBACK_SCORE,
                  matchSource: 'like',
                });
                if (results.length >= limit) break;
              }
            } catch (likeErr) {
              console.error(
                '[FTS] searchRecords LIKE fallback failed, falling back to source tables:',
                likeErr,
              );
              results.push(
                ...searchRecordsFromSourceTables(
                  options,
                  requireAllTerms,
                  fallbackTerms,
                  likeChunkGroups,
                  seenKeys,
                  remaining,
                ),
              );
            }
          }
        }
      }
    }

    return results.slice(0, limit);
  };

  const searchNotes = (options: FtsNoteSearchOptions): FtsNoteSearchResult[] => {
    const limit = clampLimit(options.limit);
    const requireAllTerms = options.requireAllTerms !== false;
    const termOperator = requireAllTerms ? 'AND' : 'OR';
    const ftsQuery = buildFtsMatchQuery(options.query, { termOperator });
    const fallbackTerms = extractFallbackSearchTerms(options.query);
    const likeChunkGroups = requireAllTerms ? extractLikeChunkTermGroups(options.query) : [];

    if (ftsQuery === null && fallbackTerms.length === 0 && likeChunkGroups.length === 0) {
      return [];
    }

    const results: FtsNoteSearchResult[] = [];
    const seenPaths = new Set<string>();

    let ftsFailed = false;
    const notesHasSegTitle = getNotesHasSegmentedTitle();
    const notesHasTagsJsonCol = getNotesHasTagsJson();
    const noteTagsJsonSelect = notesHasTagsJsonCol ? ',\n            tags_json' : '';
    if (ftsQuery !== null) {
      try {
        const bm25Expr = (() => {
          if (notesHasSegTitle && notesHasTagsJsonCol) {
            return 'bm25(fts_notes, 0.0, 0.0, 0.0, 5.0, 1.0, 3.0, 0.0)';
          }
          if (notesHasSegTitle) {
            return 'bm25(fts_notes, 0.0, 0.0, 0.0, 5.0, 1.0, 3.0)';
          }
          if (notesHasTagsJsonCol) {
            return 'bm25(fts_notes, 0.0, 0.0, 5.0, 1.0, 3.0, 0.0)';
          }
          return 'bm25(fts_notes, 0.0, 0.0, 5.0, 1.0, 3.0)';
        })();
        const sql = `
          SELECT
            note_path,
            title,
            segmented_text,
            tags_text${noteTagsJsonSelect},
            ${bm25Expr} AS rank_score
          FROM "fts_notes"
          WHERE fts_notes MATCH ?
          ORDER BY rank_score ASC
          LIMIT ?
        `;
        const rows = db.prepare(sql).all(ftsQuery, limit) as FtsNoteQueryRow[];

        for (const row of rows) {
          seenPaths.add(row.note_path);
          const presentation = resolveNotePresentation(row, fallbackTerms);
          results.push({
            notePath: row.note_path,
            title: row.title,
            excerpt: presentation.excerpt,
            tags: presentation.tags,
            score: normalizeFtsRankScore(row.rank_score),
            matchSource: 'fts',
          });
        }
      } catch (err) {
        console.error('[FTS] searchNotes failed, falling back:', err);
        ftsFailed = true;
      }
    }

    const shouldRunLikeFallback = requireAllTerms
      ? likeChunkGroups.length > 0 &&
        (ftsFailed ||
          results.length === 0 ||
          (isSingleCharacterChineseQuery(options.query) && results.length < limit))
      : fallbackTerms.length > 0 &&
        (ftsFailed ||
          results.length === 0 ||
          (isSingleCharacterChineseQuery(options.query) && results.length < limit));

    if (shouldRunLikeFallback) {
      const remaining = limit - results.length;
      if (remaining > 0) {
        let ranCacheFallback = false;
        const activeListFallback = options.noteListFallback ?? noteListFallbackReader;
        const runPreferredFallback = (maxItems: number): FtsNoteSearchResult[] => {
          if (activeListFallback) {
            const listHits = searchNotesFromListFallback(
              activeListFallback,
              requireAllTerms,
              fallbackTerms,
              likeChunkGroups,
              seenPaths,
              maxItems,
            );
            if (listHits !== null) {
              return listHits;
            }
          }
          if (noteRawCache.size > 0) {
            return searchNotesFromCacheFallback(
              requireAllTerms,
              fallbackTerms,
              likeChunkGroups,
              seenPaths,
              maxItems,
            );
          }
          return [];
        };

        if (ftsFailed && (activeListFallback || noteRawCache.size > 0)) {
          ranCacheFallback = true;
          const fallbackHits = runPreferredFallback(remaining);
          for (const item of fallbackHits) {
            seenPaths.add(item.notePath);
            results.push(item);
          }
        }

        const remainingAfterCache = limit - results.length;
        if (remainingAfterCache > 0 && (!ftsFailed || results.length === 0)) {
          const likeWhere = requireAllTerms
            ? buildAndLikeWhereClause(likeChunkGroups, ['title', 'segmented_text', 'tags_text'])
            : buildOrLikeWhereClause(pickLikeTerms(fallbackTerms, true), [
                'title',
                'segmented_text',
                'tags_text',
              ]);
          if (likeWhere) {
            try {
              const sql = `
                SELECT note_path, title, segmented_text, tags_text${notesHasTagsJsonCol ? ', tags_json' : ''}
                FROM "fts_notes"
                WHERE ${likeWhere.clause}
                ORDER BY note_path ASC
                LIMIT ?
              `;
              const likeRows = db.prepare(sql).all(...likeWhere.params, limit) as FtsNoteQueryRow[];

              for (const row of likeRows) {
                if (seenPaths.has(row.note_path)) continue;
                seenPaths.add(row.note_path);
                const presentation = resolveNotePresentation(row, fallbackTerms);
                results.push({
                  notePath: row.note_path,
                  title: row.title,
                  excerpt: presentation.excerpt,
                  tags: presentation.tags,
                  score: LIKE_FALLBACK_SCORE,
                  matchSource: 'like',
                });
                if (results.length >= limit) break;
              }
              if (!ranCacheFallback && results.length === 0 && (activeListFallback || noteRawCache.size > 0)) {
                results.push(...runPreferredFallback(remainingAfterCache));
              }
            } catch (likeErr) {
              console.error(
                '[FTS] searchNotes LIKE fallback failed, falling back to cache:',
                likeErr,
              );
              if (!ranCacheFallback) {
                results.push(...runPreferredFallback(remainingAfterCache));
              }
            }
          }
        }
      }
    }

    return results.slice(0, limit);
  };

  const setNoteRawFallback = (
    reader: ((notePath: string) => FtsNoteRawFallback | null) | null,
  ): void => {
    noteRawFallbackReader = reader;
  };

  const setNoteListFallback = (
    reader: (() => readonly FtsNoteIndexInput[]) | null,
  ): void => {
    noteListFallbackReader = reader;
  };

  return {
    syncRecordsFromSnapshot,
    upsertNoteIndex,
    removeNoteIndex,
    syncNotesBatch,
    searchRecords,
    searchNotes,
    setNoteRawFallback,
    setNoteListFallback,
  };
};

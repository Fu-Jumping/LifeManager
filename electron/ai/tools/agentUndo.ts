import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { toUserFriendlyErrorMessage } from '../../../src/shared/ai/userFacingCopy';
import { isSensitiveMediaPath, isUncOrNetworkPath } from '../../mediaAccess';
import { mergeSettings } from '../../../src/shared/settings';
import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import {
  normalizeDailyWaterRecord,
  restoreWaterIntakeToRecords,
} from '../../../src/commands/waterModel';
import { canonicalizeJsonValue } from '../toolSchemaFreeze';
import type {
  AppSettings,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DBData,
  DietFavorite,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  ReflectionLetter,
  Semester,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  WaterIntake,
  WeeklyReview,
} from '../../../src/types';
import type { AgentUndoInput, AgentUndoResult } from '../../../src/types/aiAgent';
import type {
  AgentMemoryRepository,
  MemoryAuthority,
  MemoryItem,
  MemoryStatus,
  MemoryType,
  PrivacyLevel,
} from '../../storage/agentMemoryRepository';
import type { FtsIndexRepository } from '../../storage/ftsIndexRepository';
import { executeNotesUndoToken } from './notesUndo';
import {
  parseTypedUndoToken,
  type ExportImageDeleteUndoToken,
  type UndoArrayEntityDomain,
  type UndoEntityFingerprint,
  type UndoFingerprintCollectionKey,
  type UndoJournalFingerprint,
  type UndoPostWriteCheck,
  type UndoSettingsFingerprint,
  type UndoWaterFingerprint,
} from './undoTypes';

export interface ExportArtifactRegistryLike {
  safeDeleteByUndoToken?: (
    token: ExportImageDeleteUndoToken,
    options?: { userDataDir?: string; force?: boolean },
  ) => Promise<{
    ok: boolean;
    message: string;
    conflict?: boolean;
    conflictMessage?: string;
  }>;
  verifyFileMatchesArtifact?: (
    artifactId: string,
    options?: {
      expectedFilePath?: string;
      expectedSha256?: string;
      expectedByteSize?: number;
      userDataDir?: string;
    },
  ) => Promise<{
    ok: boolean;
    filePath?: string;
    sha256?: string;
    byteSize?: number;
    errorCode?: string;
    reason?: string;
    errorMessage?: string;
    conflict?: boolean;
  }>;
  removeById?: (artifactId: string) => Promise<boolean> | boolean | void;
  remove?: (artifactId: string) => Promise<boolean> | boolean | void;
}

type MutateDBFn = <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
) => Promise<T>;

export interface ExecuteAgentUndoDeps {
  mutateDB: MutateDBFn;
  syncJournalMirror?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  memoryRepo?: AgentMemoryRepository | null;
  getNotesRoot?: () => Promise<string | null> | string | null;
  ftsRepo?: FtsIndexRepository | null;
  onNotesMutated?: () => Promise<void> | void;
  deleteExportArtifact?: (
    token: ExportImageDeleteUndoToken,
    force: boolean,
  ) => Promise<AgentUndoResult>;
  exportArtifactRegistry?: ExportArtifactRegistryLike | null;
  getUserDataDir?: () => string | undefined;
  now?: () => string;
}

interface ParsedUndoToken {
  kind: string;
  domain: string;
  [key: string]: unknown;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const parseUndoToken = (raw: string): ParsedUndoToken | null =>
  parseTypedUndoToken(raw) as unknown as ParsedUndoToken | null;

type ArrayEntityKey = UndoArrayEntityDomain;

const SIMPLE_ARRAY_DOMAINS = new Set<ArrayEntityKey>([
  'tasks',
  'taskOccurrences',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'habits',
  'habitRecords',
  'focusLogs',
  'weeklyReviews',
  'reflectionLetters',
  'courses',
  'courseExceptions',
  'semesters',
  'countdowns',
]);

const SNAPSHOT_FIELD_BY_DOMAIN: Partial<Record<ArrayEntityKey, string>> = {
  sleepRecords: 'previousRecord',
  dietRecords: 'previousRecord',
  habitRecords: 'previousRecord',
  habits: 'previousHabit',
  weeklyReviews: 'previousReview',
  courses: 'previousCourse',
  courseExceptions: 'previousCourseException',
  semesters: 'previousSemester',
  countdowns: 'previousCountdown',
};

export const UNDO_POST_WRITE_CONFLICT_MESSAGE =
  '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。';

export interface ApplyAgentUndoOptions {
  force?: boolean;
}

type FingerprintCollectionKey = UndoFingerprintCollectionKey;
type EntityFingerprint = UndoEntityFingerprint;
type JournalFingerprint = UndoJournalFingerprint;
type WaterFingerprint = UndoWaterFingerprint;
type SettingsFingerprint = UndoSettingsFingerprint;
type PostWriteCheck = UndoPostWriteCheck;

const FORBIDDEN_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const sha256Canonical = (value: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(canonicalizeJsonValue(value)), 'utf8')
    .digest('hex');

export const computeMemoryItemFingerprint = (item: MemoryItem): string =>
  sha256Canonical({
    memoryType: item.memoryType,
    domain: item.domain,
    title: item.title,
    content: item.content,
    tags: item.tags,
    validFrom: item.validFrom,
    validTo: item.validTo,
    invalidAt: item.invalidAt,
    status: item.status,
    importance: item.importance,
    confidence: item.confidence,
    evidenceCount: item.evidenceCount,
    lastConfirmedAt: item.lastConfirmedAt,
    pinned: item.pinned,
    authority: item.authority,
    privacyLevel: item.privacyLevel,
    deletedAt: item.deletedAt,
  });

const addNonEmptyId = (target: Set<string>, value: unknown): void => {
  if (typeof value === 'string' && value.trim().length > 0) {
    target.add(value);
  }
};

const addNonEmptyIds = (target: Set<string>, value: unknown): void => {
  if (Array.isArray(value)) {
    for (const item of value) {
      addNonEmptyId(target, item);
    }
  }
};

const addRecordId = (target: Set<string>, value: unknown, field = 'id'): void => {
  if (isPlainRecord(value)) {
    addNonEmptyId(target, value[field]);
  }
};

const addRecordIds = (
  target: Set<string>,
  value: unknown,
  fields: readonly string[] = ['id'],
): void => {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (isPlainRecord(item)) {
        for (const field of fields) {
          addNonEmptyId(target, item[field]);
        }
      }
    }
  }
};

const isFingerprintCollectionKey = (value: unknown): value is FingerprintCollectionKey =>
  typeof value === 'string'
  && (value === 'progressRecords' || SIMPLE_ARRAY_DOMAINS.has(value as ArrayEntityKey));

const captureEntityFingerprint = (
  draft: DBData,
  collection: FingerprintCollectionKey,
  id: string,
): EntityFingerprint => {
  const list = (draft[collection] ?? []) as Array<{
    id: string;
    updatedAt?: string;
    deletedAt?: string | null;
  }>;
  const found = list.find((item) => item.id === id);
  if (!found) {
    return {
      collection,
      id,
      exists: false,
      updatedAt: null,
      deletedAt: null,
      hash: null,
    };
  }
  return {
    collection,
    id,
    exists: true,
    updatedAt: typeof found.updatedAt === 'string' ? found.updatedAt : null,
    deletedAt: typeof found.deletedAt === 'string' ? found.deletedAt : null,
    hash: sha256Canonical(found),
  };
};

const captureJournalFingerprint = (draft: DBData, date: string): JournalFingerprint => {
  const entry = draft.journals?.[date];
  if (!entry) {
    return {
      date,
      exists: false,
      updatedAt: null,
      hash: null,
    };
  }
  const updatedAt = typeof entry.updatedAt === 'string' ? entry.updatedAt : null;
  return {
    date,
    exists: true,
    updatedAt,
    hash: sha256Canonical({
      lifeLog: entry.lifeLog ?? '',
      mood: entry.mood ?? null,
      starred: entry.starred ?? false,
      showInLibrary: entry.showInLibrary ?? null,
      updatedAt,
    }),
  };
};

const captureWaterFingerprint = (
  draft: DBData,
  date: string,
  includeDefaultGoal: boolean,
  recordId?: string,
): WaterFingerprint => {
  const activeRecords = (draft.waterRecords ?? []).filter((item) => !item.deletedAt);
  const record =
    (recordId ? activeRecords.find((item) => item.id === recordId) : undefined)
    ?? activeRecords.find((item) => item.date === date);
  const fingerprint: WaterFingerprint = !record
    ? {
        date,
        ...(recordId ? { recordId } : {}),
        exists: false,
        hash: null,
      }
    : {
        date,
        ...(recordId ? { recordId } : {}),
        exists: true,
        hash: sha256Canonical({
          amount: record.amount,
          goal: record.goal,
          deletedAt: record.deletedAt ?? null,
          intakes: record.intakes ?? [],
        }),
      };
  if (includeDefaultGoal) {
    fingerprint.defaultGoal = draft.settings?.diet?.dailyWaterGoal ?? null;
  }
  return fingerprint;
};

const collectSettingsPaths = (patch: Record<string, unknown>): string[][] => {
  const paths: string[][] = [];
  for (const [section, sectionValues] of Object.entries(patch)) {
    if (FORBIDDEN_SETTING_KEYS.has(section)) continue;
    if (isPlainRecord(sectionValues)) {
      for (const key of Object.keys(sectionValues)) {
        if (FORBIDDEN_SETTING_KEYS.has(key)) continue;
        paths.push([section, key]);
      }
    } else {
      paths.push([section]);
    }
  }
  return paths;
};

const readSettingsByPaths = (
  settings: AppSettings | undefined,
  paths: readonly string[][],
): Record<string, unknown> => {
  const root = (settings ?? {}) as Record<string, unknown>;
  const snapshot: Record<string, unknown> = {};
  for (const segments of paths) {
    let cursor: unknown = root;
    for (const seg of segments) {
      if (FORBIDDEN_SETTING_KEYS.has(seg)) {
        cursor = undefined;
        break;
      }
      if (isPlainRecord(cursor)) {
        cursor = cursor[seg];
      } else {
        cursor = undefined;
        break;
      }
    }
    snapshot[segments.join('.')] = cursor === undefined ? null : cursor;
  }
  return snapshot;
};

const buildEntitiesList = (
  draft: DBData,
  groups: ReadonlyArray<{ collection: FingerprintCollectionKey; ids: ReadonlySet<string> }>,
): EntityFingerprint[] => {
  const seen = new Set<string>();
  const entities: EntityFingerprint[] = [];
  for (const { collection, ids } of groups) {
    for (const id of ids) {
      const key = `${collection}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entities.push(captureEntityFingerprint(draft, collection, id));
    }
  }
  return entities;
};

const buildPostWriteCheck = (draft: DBData, token: ParsedUndoToken): PostWriteCheck | null => {
  const { domain, kind } = token;

  if (domain === 'tasks') {
    const taskIds = new Set<string>();
    addNonEmptyId(taskIds, token.entityId);
    addNonEmptyId(taskIds, token.createdId);
    addNonEmptyIds(taskIds, token.createdIds);
    addRecordId(taskIds, token.previousSnapshot);
    addRecordIds(taskIds, token.previousSnapshots, ['id']);
    addRecordId(taskIds, token.previousTask);
    addRecordIds(taskIds, token.previousTasks, ['id']);
    addRecordIds(taskIds, token.items, ['taskId', 'entityId', 'id']);
    addRecordIds(taskIds, token.previousEntries, ['taskId', 'entityId', 'id']);

    const occIds = new Set<string>();
    addNonEmptyIds(occIds, token.createdTaskOccurrenceIds);
    addRecordIds(occIds, token.previousTaskOccurrences, ['id']);

    const progressIds = new Set<string>();
    addNonEmptyId(progressIds, token.createdProgressRecordId);
    addNonEmptyIds(progressIds, token.createdProgressIds);
    addRecordIds(progressIds, token.previousProgressRecords, ['id']);

    const entities = buildEntitiesList(draft, [
      { collection: 'tasks', ids: taskIds },
      { collection: 'taskOccurrences', ids: occIds },
      { collection: 'progressRecords', ids: progressIds },
    ]);
    return entities.length > 0 ? { version: 1, entities } : null;
  }

  if (domain === 'journals') {
    const date = typeof token.date === 'string' ? token.date.trim() : '';
    if (!date) return null;
    return {
      version: 1,
      journal: captureJournalFingerprint(draft, date),
    };
  }

  if (domain === 'waterRecords') {
    const date = typeof token.date === 'string' ? token.date.trim() : '';
    if (!date) return null;
    const includeDefaultGoal =
      typeof token.previousDefaultGoal === 'number' && Number.isFinite(token.previousDefaultGoal);
    const recordId =
      typeof token.recordId === 'string' && token.recordId.trim().length > 0
        ? token.recordId.trim()
        : typeof token.entityId === 'string' && token.entityId.trim().length > 0
          ? token.entityId.trim()
          : undefined;
    return {
      version: 1,
      water: captureWaterFingerprint(draft, date, includeDefaultGoal, recordId),
    };
  }

  if (domain === 'progressRecords') {
    const progressIds = new Set<string>();
    addNonEmptyId(progressIds, token.recordId);
    addNonEmptyId(progressIds, token.createdId);
    addNonEmptyId(progressIds, token.entityId);
    addNonEmptyIds(progressIds, token.createdIds);
    // 兼容历史 progress.log 将父任务放在 previousSnapshot 的旧令牌，避免错把父任务 ID 当成进度记录 ID。
    const isLegacyTaskSnapshot =
      kind === 'snapshot-restore'
      && isPlainRecord(token.previousSnapshot)
      && typeof token.recordId === 'string'
      && token.previousSnapshot.id !== token.recordId;
    if (!isLegacyTaskSnapshot) {
      addRecordId(progressIds, token.previousSnapshot);
    }
    addRecordId(progressIds, token.previousRecord);
    addRecordIds(progressIds, token.previousSnapshots, ['id']);
    addRecordIds(progressIds, token.previousRecords, ['id']);

    const taskIds = new Set<string>();
    addRecordId(taskIds, token.previousTask);
    if (isLegacyTaskSnapshot) {
      addRecordId(taskIds, token.previousSnapshot);
    }

    const entities = buildEntitiesList(draft, [
      { collection: 'progressRecords', ids: progressIds },
      { collection: 'tasks', ids: taskIds },
    ]);
    return entities.length > 0 ? { version: 1, entities } : null;
  }

  if (domain === 'focusLogs') {
    const focusIds = new Set<string>();
    addNonEmptyId(focusIds, token.entityId);
    addNonEmptyId(focusIds, token.createdId);
    addNonEmptyIds(focusIds, token.createdIds);
    addRecordId(focusIds, token.previousSnapshot);
    addRecordId(focusIds, token.previousRecord);
    addRecordIds(focusIds, token.previousLogs, ['id']);

    const taskIds = new Set<string>();
    addRecordIds(taskIds, token.previousTasks, ['id']);

    const progressIds = new Set<string>();
    addNonEmptyIds(progressIds, token.createdProgressIds);
    addRecordIds(progressIds, token.previousProgressRecords, ['id']);

    const habitRecordIds = new Set<string>();
    addNonEmptyIds(habitRecordIds, token.createdHabitIds);
    addRecordIds(habitRecordIds, token.previousHabitRecords, ['id']);

    const entities = buildEntitiesList(draft, [
      { collection: 'focusLogs', ids: focusIds },
      { collection: 'tasks', ids: taskIds },
      { collection: 'progressRecords', ids: progressIds },
      { collection: 'habitRecords', ids: habitRecordIds },
    ]);
    return entities.length > 0 ? { version: 1, entities } : null;
  }

  if (domain === 'settings') {
    if (kind === 'patch-restore' && isPlainRecord(token.previousPatch)) {
      const paths = collectSettingsPaths(token.previousPatch);
      if (paths.length === 0) return null;
      return {
        version: 1,
        settings: {
          mode: 'patch',
          paths,
          hash: sha256Canonical(readSettingsByPaths(draft.settings, paths)),
        },
      };
    }
    if (kind === 'snapshot-restore') {
      return {
        version: 1,
        settings: {
          mode: 'snapshot',
          hash: sha256Canonical(draft.settings ?? null),
        },
      };
    }
    return null;
  }

  if (SIMPLE_ARRAY_DOMAINS.has(domain as ArrayEntityKey)) {
    const collection = domain as ArrayEntityKey;
    const ids = new Set<string>();
    addNonEmptyId(ids, token.entityId);
    addNonEmptyId(ids, token.createdId);
    addNonEmptyIds(ids, token.createdIds);
    addRecordId(ids, token.previousSnapshot);
    addRecordIds(ids, token.previousSnapshots, ['id']);
    addRecordId(ids, token.previousRecord);
    addRecordId(ids, token.previousHabit);
    addRecordId(ids, token.previousReview);
    addRecordId(ids, token.previousCourse);
    addRecordId(ids, token.previousCourseException);
    addRecordId(ids, token.previousSemester);
    addRecordId(ids, token.previousCountdown);
    addRecordIds(ids, token.previousRecords, ['id']);
    if (collection === 'semesters') {
      addRecordIds(ids, token.previousSemesters, ['id']);
    }

    const groups: Array<{ collection: FingerprintCollectionKey; ids: ReadonlySet<string> }> = [
      { collection, ids },
    ];
    if (collection === 'habits') {
      const habitRecordIds = new Set<string>();
      addRecordIds(habitRecordIds, token.previousHabitRecords, ['id']);
      if (habitRecordIds.size > 0) {
        groups.push({ collection: 'habitRecords', ids: habitRecordIds });
      }
    }
    if (collection === 'reflectionLetters') {
      const createdTaskIds = new Set<string>();
      addNonEmptyId(createdTaskIds, token.createdTaskId);
      if (createdTaskIds.size > 0) {
        groups.push({ collection: 'tasks', ids: createdTaskIds });
      }
    }

    const entities = buildEntitiesList(draft, groups);
    return entities.length > 0 ? { version: 1, entities } : null;
  }

  return null;
};

const verifyPostWriteCheck = (draft: DBData, rawCheck: unknown): boolean => {
  if (!isPlainRecord(rawCheck)) {
    return true;
  }

  if (Array.isArray(rawCheck.entities)) {
    for (const entry of rawCheck.entities) {
      if (!isPlainRecord(entry) || !isFingerprintCollectionKey(entry.collection) || typeof entry.id !== 'string') {
        continue;
      }
      const current = captureEntityFingerprint(draft, entry.collection, entry.id);
      const expectedExists = Boolean(entry.exists);
      const expectedUpdatedAt = typeof entry.updatedAt === 'string' ? entry.updatedAt : null;
      const expectedDeletedAt = typeof entry.deletedAt === 'string' ? entry.deletedAt : null;
      const expectedHash = typeof entry.hash === 'string' ? entry.hash : null;
      if (
        current.exists !== expectedExists
        || current.updatedAt !== expectedUpdatedAt
        || current.deletedAt !== expectedDeletedAt
        || current.hash !== expectedHash
      ) {
        return false;
      }
    }
  }

  if (isPlainRecord(rawCheck.journal) && typeof rawCheck.journal.date === 'string') {
    const current = captureJournalFingerprint(draft, rawCheck.journal.date);
    const expectedExists = Boolean(rawCheck.journal.exists);
    const expectedUpdatedAt = typeof rawCheck.journal.updatedAt === 'string'
      ? rawCheck.journal.updatedAt
      : null;
    const expectedHash = typeof rawCheck.journal.hash === 'string' ? rawCheck.journal.hash : null;
    if (
      current.exists !== expectedExists
      || current.updatedAt !== expectedUpdatedAt
      || current.hash !== expectedHash
    ) {
      return false;
    }
  }

  if (isPlainRecord(rawCheck.water) && typeof rawCheck.water.date === 'string') {
    const includeDefaultGoal = rawCheck.water.defaultGoal !== undefined;
    const recordId =
      typeof rawCheck.water.recordId === 'string' && rawCheck.water.recordId.trim().length > 0
        ? rawCheck.water.recordId.trim()
        : undefined;
    const current = captureWaterFingerprint(draft, rawCheck.water.date, includeDefaultGoal, recordId);
    const expectedExists = Boolean(rawCheck.water.exists);
    const expectedHash = typeof rawCheck.water.hash === 'string' ? rawCheck.water.hash : null;
    const expectedDefaultGoal =
      typeof rawCheck.water.defaultGoal === 'number' ? rawCheck.water.defaultGoal : null;
    if (
      current.exists !== expectedExists
      || current.hash !== expectedHash
      || (includeDefaultGoal && current.defaultGoal !== expectedDefaultGoal)
    ) {
      return false;
    }
  }

  if (isPlainRecord(rawCheck.settings) && typeof rawCheck.settings.hash === 'string') {
    if (rawCheck.settings.mode === 'patch' && Array.isArray(rawCheck.settings.paths)) {
      const paths = rawCheck.settings.paths.filter(
        (seg): seg is string[] =>
          Array.isArray(seg) && seg.every((part) => typeof part === 'string'),
      );
      const currentHash = sha256Canonical(readSettingsByPaths(draft.settings, paths));
      if (currentHash !== rawCheck.settings.hash) {
        return false;
      }
    } else if (rawCheck.settings.mode === 'snapshot') {
      const currentHash = sha256Canonical(draft.settings ?? null);
      if (currentHash !== rawCheck.settings.hash) {
        return false;
      }
    }
  }

  return true;
};

/**
 * 在写事务完成后，为结构化 undoToken 附加写后状态指纹（postWriteCheck），
 * 以便撤销前检测用户在助手修改后是否又手动编辑过同一记录。
 */
export const attachPostWriteCheckToUndoToken = (
  draft: DBData,
  rawUndoToken: string,
): string => {
  const parsed = parseUndoToken(rawUndoToken);
  if (!parsed || parsed.postWriteCheck !== undefined) {
    return rawUndoToken;
  }
  const postWriteCheck = buildPostWriteCheck(draft, parsed);
  if (!postWriteCheck) {
    return rawUndoToken;
  }
  return JSON.stringify({
    ...parsed,
    postWriteCheck,
  });
};

const upsertEntityById = <T extends { id: string }>(list: T[] | undefined, entity: T): T[] => {
  const current = list ?? [];
  const idx = current.findIndex((item) => item.id === entity.id);
  return idx >= 0
    ? current.map((item, i) => (i === idx ? entity : item))
    : [...current, entity];
};

const undoWaterRecords = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const defaultGoal = draft.settings?.diet?.dailyWaterGoal ?? 2000;
  const date = typeof token.date === 'string' ? token.date : '';
  const tokenRecordId =
    typeof token.recordId === 'string' && token.recordId.trim().length > 0
      ? token.recordId.trim()
      : typeof token.entityId === 'string' && token.entityId.trim().length > 0
        ? token.entityId.trim()
        : undefined;
  const currentRecords = draft.waterRecords ?? [];

  if (token.kind === 'create-rollback') {
    const intakeId = typeof token.intakeId === 'string' ? token.intakeId : '';
    if (!date || !intakeId) {
      return { ok: false, changedKeys: [], message: '撤销信息缺少日期或记录明细，暂时无法撤销' };
    }
    const targetRecord =
      (tokenRecordId
        ? currentRecords.find((record) => record.id === tokenRecordId && !record.deletedAt)
        : undefined)
      ?? currentRecords.find((record) => record.date === date && !record.deletedAt);
    if (!targetRecord) {
      return { ok: false, changedKeys: [], message: `未找到 ${date} 的饮水记录` };
    }
    const remainingIntakes = (targetRecord.intakes ?? []).filter(
      (item) => item.intakeId !== intakeId,
    );
    const previousGoal = typeof token.previousGoal === 'number' && Number.isFinite(token.previousGoal)
      ? token.previousGoal
      : undefined;
    const updatedRecord = normalizeDailyWaterRecord(
      {
        ...targetRecord,
        ...(previousGoal !== undefined ? { goal: previousGoal } : {}),
        updatedAt: nowIso,
        amount: undefined,
        intakes: remainingIntakes,
      },
      previousGoal ?? defaultGoal,
    );
    draft.waterRecords = currentRecords.map((record) =>
      record.id === targetRecord.id ? updatedRecord : record,
    );
    return {
      ok: true,
      changedKeys: ['waterRecords'],
      message: `已撤销 ${date} 的饮水新增（当前 ${updatedRecord.amount}ml）`,
    };
  }

  if (token.kind === 'restore-water-intake') {
    const intake = token.intake as WaterIntake | undefined;
    if (!date || !intake?.intakeId) {
      return { ok: false, changedKeys: [], message: '饮水恢复信息不完整，暂时无法恢复' };
    }
    const restored = restoreWaterIntakeToRecords(
      currentRecords,
      { date, intake },
      { defaultGoal, nowIso },
    );
    draft.waterRecords = restored.records;
    return {
      ok: true,
      changedKeys: ['waterRecords'],
      message: `已恢复 ${date} 的饮水记录（当前 ${restored.record.amount}ml）`,
    };
  }

  if (token.kind === 'snapshot-restore') {
    if (!date) {
      return { ok: false, changedKeys: [], message: '饮水撤销信息缺少日期，暂时无法恢复' };
    }
    const previousRecord = (
      token.previousSnapshot !== undefined ? token.previousSnapshot : (token.previousWater ?? token.previousRecord)
    ) as DailyWater | null | undefined;
    if (previousRecord) {
      draft.waterRecords = upsertEntityById(currentRecords, previousRecord);
    } else if (tokenRecordId) {
      draft.waterRecords = currentRecords.filter((record) => record.id !== tokenRecordId);
    } else {
      draft.waterRecords = currentRecords.filter((record) => !(record.date === date && !record.deletedAt));
    }
    const changedKeys: Array<keyof DBData> = ['waterRecords'];
    if (typeof token.previousDefaultGoal === 'number' && Number.isFinite(token.previousDefaultGoal)) {
      draft.settings = {
        ...(draft.settings ?? {}),
        diet: {
          ...(draft.settings?.diet ?? { dailyWaterGoal: 2000 }),
          dailyWaterGoal: token.previousDefaultGoal,
        },
      } as DBData['settings'];
      changedKeys.push('settings');
    }
    return {
      ok: true,
      changedKeys,
      message: `已恢复 ${date} 的饮水记录`,
    };
  }

  return { ok: false, changedKeys: [], message: '这项饮水操作暂不支持自动撤销' };
};

const applyTaskExtraRestores = (
  draft: DBData,
  token: ParsedUndoToken,
  changedKeys: Array<keyof DBData>,
): number => {
  let touched = 0;
  const createdProgressIds = new Set<string>();
  if (typeof token.createdProgressRecordId === 'string' && token.createdProgressRecordId) {
    createdProgressIds.add(token.createdProgressRecordId);
  }
  if (Array.isArray(token.createdProgressIds)) {
    for (const id of token.createdProgressIds) {
      if (typeof id === 'string' && id) createdProgressIds.add(id);
    }
  }
  const prevTaskProgress = Array.isArray(token.previousProgressRecords)
    ? (token.previousProgressRecords as ProgressRecord[])
    : [];
  if (createdProgressIds.size > 0 || prevTaskProgress.length > 0) {
    let nextProgress = (draft.progressRecords ?? []).filter((r) => !createdProgressIds.has(r.id));
    for (const prevRec of prevTaskProgress) {
      if (prevRec?.id) {
        nextProgress = upsertEntityById(nextProgress, prevRec);
      }
    }
    draft.progressRecords = nextProgress;
    if (!changedKeys.includes('progressRecords')) changedKeys.push('progressRecords');
    touched += createdProgressIds.size + prevTaskProgress.length;
  }

  const createdOccIds = new Set<string>();
  if (Array.isArray(token.createdTaskOccurrenceIds)) {
    for (const id of token.createdTaskOccurrenceIds) {
      if (typeof id === 'string' && id) createdOccIds.add(id);
    }
  }
  const prevOccs = Array.isArray(token.previousTaskOccurrences)
    ? (token.previousTaskOccurrences as TaskOccurrenceRecord[])
    : [];
  if (createdOccIds.size > 0 || prevOccs.length > 0) {
    let nextOccs = (draft.taskOccurrences ?? []).filter((o) => !createdOccIds.has(o.id));
    for (const prevOcc of prevOccs) {
      if (prevOcc?.id) {
        nextOccs = upsertEntityById(nextOccs, prevOcc);
      }
    }
    draft.taskOccurrences = nextOccs;
    if (!changedKeys.includes('taskOccurrences')) changedKeys.push('taskOccurrences');
    touched += createdOccIds.size + prevOccs.length;
  }

  return touched;
};

const undoTasks = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const currentTasks = draft.tasks ?? [];

  if (token.kind === 'restore-fields') {
    const entityId = typeof token.entityId === 'string' ? token.entityId : '';
    const previousFields = isPlainRecord(token.previousFields) ? token.previousFields : null;
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    if (!entityId || !previousFields) {
      return { ok: false, changedKeys: [], message: '任务撤销信息无效，暂时无法恢复' };
    }
    let matched = false;
    draft.tasks = currentTasks.map((task) => {
      if (task.id !== entityId) return task;
      matched = true;
      const next: Record<string, unknown> = {
        ...task,
        ...(previousFields as Partial<Task>),
        updatedAt: previousUpdatedAt,
      };
      if (Array.isArray(token.unsetFields)) {
        for (const field of token.unsetFields) {
          if (typeof field === 'string' && field) {
            delete next[field];
          }
        }
      }
      return next as unknown as Task;
    });
    if (!matched) {
      return { ok: false, changedKeys: [], message: '找不到原来的那条待办任务，可能已经被清理了' };
    }
    const changedKeys: Array<keyof DBData> = ['tasks'];
    // 增量回滚目标任务关联进度与周期实例（复用 applyTaskExtraRestores），严禁全表覆盖误删其他任务记录。
    applyTaskExtraRestores(draft, token, changedKeys);
    return { ok: true, changedKeys, message: '已恢复任务原有内容' };
  }

  if (token.kind === 'batch-snapshot-restore') {
    const previousTasks = Array.isArray(token.previousSnapshots)
      ? (token.previousSnapshots as Task[])
      : Array.isArray(token.previousTasks)
        ? (token.previousTasks as Task[])
        : [];
    const changedKeys: Array<keyof DBData> = [];
    if (previousTasks.length > 0) {
      let nextTasks = currentTasks;
      for (const prev of previousTasks) {
        if (prev?.id) {
          nextTasks = upsertEntityById(nextTasks, prev);
        }
      }
      draft.tasks = nextTasks;
      changedKeys.push('tasks');
    }
    const extraTouched = applyTaskExtraRestores(draft, token, changedKeys);
    if (previousTasks.length === 0 && extraTouched === 0) {
      return { ok: false, changedKeys: [], message: '批量任务快照信息为空' };
    }
    return {
      ok: true,
      changedKeys,
      message: `已撤销对 ${previousTasks.length + extraTouched} 项任务的批量修改`,
    };
  }

  if (token.kind === 'snapshot-restore') {
    const previousTask = (token.previousSnapshot ?? token.previousTask) as Task | undefined;
    if (!previousTask?.id) {
      return { ok: false, changedKeys: [], message: '任务快照信息不完整，暂时无法恢复' };
    }
    draft.tasks = upsertEntityById(currentTasks, previousTask);
    const changedKeys: Array<keyof DBData> = ['tasks'];
    applyTaskExtraRestores(draft, token, changedKeys);
    return { ok: true, changedKeys, message: `已恢复任务「${previousTask.title}」原有状态` };
  }

  if (token.kind === 'restore-soft-delete') {
    const entityId = typeof token.entityId === 'string' ? token.entityId : '';
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    const previousDeletedAt = typeof token.previousDeletedAt === 'string'
      ? token.previousDeletedAt
      : undefined;
    if (!entityId) {
      return { ok: false, changedKeys: [], message: '任务恢复信息不完整，暂时无法撤回删除' };
    }
    let matched = false;
    draft.tasks = currentTasks.map((task) => {
      if (task.id !== entityId) return task;
      matched = true;
      return {
        ...task,
        updatedAt: previousUpdatedAt,
        deletedAt: previousDeletedAt,
      };
    });
    return matched
      ? { ok: true, changedKeys: ['tasks'], message: '已从回收站恢复该任务' }
      : { ok: false, changedKeys: [], message: '找不到原来的那条待办任务，可能已经被清理了' };
  }

  if (token.kind === 'batch-restore-fields') {
    const items = Array.isArray(token.items) ? token.items : [];
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      if (isPlainRecord(item)) {
        const key = typeof item.taskId === 'string'
          ? item.taskId
          : typeof item.entityId === 'string'
            ? item.entityId
            : '';
        if (key) {
          byId.set(key, item);
        }
      }
    }
    const changedKeys: Array<keyof DBData> = [];
    let restoredCount = 0;
    if (byId.size > 0) {
      draft.tasks = currentTasks.map((task) => {
        const snap = byId.get(task.id);
        if (!snap) return task;
        restoredCount += 1;
        const updatedAt = typeof snap.updatedAt === 'string'
          ? snap.updatedAt
          : typeof snap.previousUpdatedAt === 'string'
            ? snap.previousUpdatedAt
            : nowIso;
        if (isPlainRecord(snap.previousFields)) {
          const next: Record<string, unknown> = {
            ...task,
            ...(snap.previousFields as Partial<Task>),
            updatedAt,
          };
          if (Array.isArray(snap.unsetFields)) {
            for (const field of snap.unsetFields) {
              if (typeof field === 'string' && field) {
                delete next[field];
              }
            }
          }
          return next as unknown as Task;
        }
        return {
          ...task,
          planDate: (snap.planDate !== undefined ? snap.planDate : snap.previousPlanDate) as string | undefined,
          startDate: snap.startDate as string | undefined,
          startTime: (snap.startTime !== undefined ? snap.startTime : snap.previousStartTime) as string | undefined,
          endTime: (snap.endTime !== undefined ? snap.endTime : snap.previousEndTime) as string | undefined,
          updatedAt,
        };
      });
      if (restoredCount > 0) {
        changedKeys.push('tasks');
      }
    }
    const extraTouched = applyTaskExtraRestores(draft, token, changedKeys);
    if (restoredCount === 0 && extraTouched === 0) {
      return { ok: false, changedKeys: [], message: '未匹配到待恢复的任务记录' };
    }
    return {
      ok: true,
      changedKeys,
      message: `已撤销对 ${restoredCount + extraTouched} 项任务的批量修改`,
    };
  }

  return { ok: false, changedKeys: [], message: '这项任务操作暂不支持自动撤销' };
};

const undoJournals = (
  draft: DBData,
  token: ParsedUndoToken,
  nowIso: string,
): { ok: boolean; changedKeys: Array<keyof DBData>; message: string } => {
  const date = typeof token.date === 'string' ? token.date : '';
  if (!date) {
    return { ok: false, changedKeys: [], message: '日记撤销信息缺少日期' };
  }
  const currentJournals = { ...(draft.journals ?? {}) };

  if (token.kind === 'journal.appendDailySummary') {
    if (!token.existed) {
      delete currentJournals[date];
      draft.journals = currentJournals;
      return { ok: true, changedKeys: ['journals'], message: `已撤销新建 ${date} 日记` };
    }
    const prevJournalObj = token.previousSnapshot ?? token.previousJournal;
    if (prevJournalObj && typeof prevJournalObj === 'object') {
      currentJournals[date] = prevJournalObj as DailyJournal;
      draft.journals = currentJournals;
      return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 日记原有内容` };
    }
    const existing = currentJournals[date];
    if (!existing) {
      return { ok: false, changedKeys: [], message: `未找到 ${date} 日记` };
    }
    const previousLifeLog = typeof token.previousLifeLog === 'string' ? token.previousLifeLog : '';
    const previousUpdatedAt = typeof token.previousUpdatedAt === 'string'
      ? token.previousUpdatedAt
      : nowIso;
    currentJournals[date] = {
      ...existing,
      lifeLog: previousLifeLog,
      ...(token.previousShowInLibrary !== undefined
        ? { showInLibrary: Boolean(token.previousShowInLibrary) }
        : {}),
      updatedAt: previousUpdatedAt,
    };
    draft.journals = currentJournals;
    return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 日记原有正文` };
  }

  if (token.kind === 'snapshot-restore') {
    const previousJournal = (
      token.previousSnapshot !== undefined ? token.previousSnapshot : token.previousJournal
    ) as DailyJournal | null | undefined;
    if (previousJournal) {
      currentJournals[date] = previousJournal;
    } else {
      delete currentJournals[date];
    }
    draft.journals = currentJournals;
    return { ok: true, changedKeys: ['journals'], message: `已恢复 ${date} 的日记内容` };
  }

  return { ok: false, changedKeys: [], message: '这项日记操作暂不支持自动撤销' };
};

/**
 * 在内存 draft 上同步应用单条 undoToken，供单条撤销与多令牌原子批次撤销共用。
 */
export const applyAgentUndoTokenToDraft = (
  draft: DBData,
  undoToken: string,
  nowIso: string,
  summary?: string,
  options?: ApplyAgentUndoOptions,
): {
  ok: boolean;
  conflict?: boolean;
  conflictMessage?: string;
  changedKeys: Array<keyof DBData>;
  message: string;
  journalSync?: { date: string; entry: DailyJournal | undefined };
} => {
  const parsed = parseUndoToken(undoToken);
  if (!parsed) {
    return { ok: false, changedKeys: [], message: '撤销信息无效或已失效，暂时无法撤销' };
  }

  if (options?.force !== true && parsed.postWriteCheck !== undefined) {
    if (!verifyPostWriteCheck(draft, parsed.postWriteCheck)) {
      return {
        ok: false,
        conflict: true,
        conflictMessage: UNDO_POST_WRITE_CONFLICT_MESSAGE,
        changedKeys: [],
        message: UNDO_POST_WRITE_CONFLICT_MESSAGE,
      };
    }
  }

  const { kind, domain } = parsed;

  if (domain === 'waterRecords') {
    return undoWaterRecords(draft, parsed, nowIso);
  }

  if (domain === 'journals') {
    const res = undoJournals(draft, parsed, nowIso);
    if (res.ok && typeof parsed.date === 'string' && parsed.date) {
      return {
        ...res,
        journalSync: {
          date: parsed.date,
          entry: draft.journals?.[parsed.date],
        },
      };
    }
    return res;
  }

  if (domain === 'settings' && kind === 'patch-restore') {
    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const previousPatch = isPlainRecord(parsed.previousPatch) ? parsed.previousPatch : {};
    const currentSettings = structuredClone(draft.settings ?? {}) as Record<string, unknown>;
    for (const [section, sectionValues] of Object.entries(previousPatch)) {
      if (FORBIDDEN_KEYS.has(section)) continue;
      if (isPlainRecord(sectionValues)) {
        const nextSection = isPlainRecord(currentSettings[section])
          ? { ...(currentSettings[section] as Record<string, unknown>) }
          : {};
        for (const [key, value] of Object.entries(sectionValues)) {
          if (FORBIDDEN_KEYS.has(key)) continue;
          if (value === null) {
            delete nextSection[key];
          } else {
            nextSection[key] = value;
          }
        }
        currentSettings[section] = nextSection;
      } else if (sectionValues === null) {
        delete currentSettings[section];
      } else {
        currentSettings[section] = sectionValues;
      }
    }
    draft.settings = mergeSettings(currentSettings as Partial<AppSettings>);
    return {
      ok: true,
      changedKeys: ['settings'],
      message: '已恢复修改前的公开应用设置',
    };
  }

  if (domain === 'settings' && kind === 'snapshot-restore') {
    const previousSettings = (
      parsed.previousSnapshot !== undefined ? parsed.previousSnapshot : parsed.previousSettings
    ) as AppSettings | null | undefined;
    if (previousSettings) {
      draft.settings = previousSettings;
    } else {
      delete draft.settings;
    }
    return {
      ok: true,
      changedKeys: ['settings'],
      message: '已恢复修改前的应用设置',
    };
  }

  if (domain === 'progressRecords' && kind === 'restore-soft-delete') {
    const prev = (parsed.previousSnapshot ?? parsed.previousRecord) as ProgressRecord | undefined;
    if (!prev?.id) {
      return { ok: false, changedKeys: [], message: '项目进度恢复信息不完整，暂时无法恢复' };
    }
    draft.progressRecords = upsertEntityById(draft.progressRecords, prev);
    const changedKeys: Array<keyof DBData> = ['progressRecords'];
    const previousTask = parsed.previousTask as Task | undefined;
    if (previousTask?.id) {
      draft.tasks = upsertEntityById(draft.tasks, previousTask);
      changedKeys.push('tasks');
    }
    return { ok: true, changedKeys, message: '已恢复被删除的项目进度记录' };
  }

  if (domain === 'progressRecords' && kind === 'snapshot-restore') {
    const recordId = typeof parsed.recordId === 'string' ? parsed.recordId : '';
    const previousTask = (parsed.previousSnapshot ?? parsed.previousTask) as Task | undefined;
    if (!recordId || !previousTask?.id) {
      return { ok: false, changedKeys: [], message: '项目进度撤销信息不完整，暂时无法撤销' };
    }
    draft.progressRecords = (draft.progressRecords ?? []).filter(
      (item: ProgressRecord) => item.id !== recordId,
    );
    draft.tasks = upsertEntityById(draft.tasks, previousTask);
    return {
      ok: true,
      changedKeys: ['progressRecords', 'tasks'],
      message: '已撤销本次进度记录并恢复项目状态',
    };
  }

  if (domain === 'tasks' && kind !== 'create-rollback') {
    return undoTasks(draft, parsed, nowIso);
  }

  if (SIMPLE_ARRAY_DOMAINS.has(domain as ArrayEntityKey)) {
    const collectionKey = domain as ArrayEntityKey;
    const changedKeys: Array<keyof DBData> = [collectionKey];

    if (kind === 'create-rollback') {
      const entityId = typeof parsed.entityId === 'string' ? parsed.entityId : '';
      const createdIdsList = Array.isArray(parsed.createdIds)
        ? parsed.createdIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      const idsToRemove = new Set<string>(createdIdsList);
      if (entityId) {
        idsToRemove.add(entityId);
      }
      if (idsToRemove.size === 0) {
        return { ok: false, changedKeys: [], message: '记录撤销信息不完整，暂时无法撤回新增' };
      }
      const currentList = (draft[collectionKey] ?? []) as Array<{ id: string }>;
      const removedItems = currentList.filter((item) => idsToRemove.has(item.id));
      let nextList = currentList.filter((item) => !idsToRemove.has(item.id));
      if (collectionKey === 'semesters' && Array.isArray(parsed.previousSemesters)) {
        for (const prevSem of parsed.previousSemesters as Semester[]) {
          if (prevSem?.id) nextList = upsertEntityById(nextList, prevSem);
        }
      }
      (draft[collectionKey] as Array<{ id: string }>) = nextList;
      if (collectionKey === 'tasks') {
        applyTaskExtraRestores(draft, parsed, changedKeys);
      }
      if (collectionKey === 'focusLogs') {
        draft.dailyStats = buildDailyStatsFromFocusLogs(draft.focusLogs ?? []);
        changedKeys.push('dailyStats');
        let restoredAnyExtra = false;
        if (Array.isArray(parsed.previousTasks) && parsed.previousTasks.length > 0) {
          let nextTasks = draft.tasks ?? [];
          for (const prevTask of parsed.previousTasks as Task[]) {
            if (prevTask?.id) nextTasks = upsertEntityById(nextTasks, prevTask);
          }
          draft.tasks = nextTasks;
          changedKeys.push('tasks');
          restoredAnyExtra = true;
        }
        if (
          (Array.isArray(parsed.createdProgressIds) && parsed.createdProgressIds.length > 0)
          || (Array.isArray(parsed.previousProgressRecords) && parsed.previousProgressRecords.length > 0)
        ) {
          const removeIds = new Set(Array.isArray(parsed.createdProgressIds) ? parsed.createdProgressIds as string[] : []);
          let nextProgress = (draft.progressRecords ?? []).filter((r) => !removeIds.has(r.id));
          for (const prevRec of (Array.isArray(parsed.previousProgressRecords) ? parsed.previousProgressRecords as ProgressRecord[] : [])) {
            if (prevRec?.id) nextProgress = upsertEntityById(nextProgress, prevRec);
          }
          draft.progressRecords = nextProgress;
          changedKeys.push('progressRecords');
          restoredAnyExtra = true;
        }
        if (
          (Array.isArray(parsed.createdHabitIds) && parsed.createdHabitIds.length > 0)
          || (Array.isArray(parsed.previousHabitRecords) && parsed.previousHabitRecords.length > 0)
        ) {
          const removeIds = new Set(Array.isArray(parsed.createdHabitIds) ? parsed.createdHabitIds as string[] : []);
          let nextHabits = (draft.habitRecords ?? []).filter((r) => !removeIds.has(r.id));
          for (const prevRec of (Array.isArray(parsed.previousHabitRecords) ? parsed.previousHabitRecords as DBData['habitRecords'] : [])) {
            if (prevRec?.id) nextHabits = upsertEntityById(nextHabits, prevRec);
          }
          draft.habitRecords = nextHabits;
          changedKeys.push('habitRecords');
          restoredAnyExtra = true;
        }
        if (!restoredAnyExtra) {
          const deductByTaskId = new Map<string, number>();
          for (const removed of removedItems) {
            const logItem = removed as unknown as FocusLog;
            if (!logItem?.taskId) continue;
            const duration = Number.isFinite(logItem.duration) ? logItem.duration : 0;
            deductByTaskId.set(logItem.taskId, (deductByTaskId.get(logItem.taskId) ?? 0) + duration);
          }
          if (deductByTaskId.size > 0) {
            draft.tasks = (draft.tasks ?? []).map((task) => {
              const deduct = deductByTaskId.get(task.id);
              if (deduct === undefined) return task;
              return {
                ...task,
                timeSpent: Math.max(0, (task.timeSpent || 0) - deduct),
                updatedAt: nowIso,
              };
            });
            changedKeys.push('tasks');
          }
        }
      }
      return {
        ok: true,
        changedKeys,
        message: `已撤销${summary ? `：${summary}` : '该次新建记录'}`,
      };
    }

    if (collectionKey === 'focusLogs' && (kind === 'restore-soft-delete' || kind === 'snapshot-restore')) {
      const previousLogs = Array.isArray(parsed.previousLogs) ? (parsed.previousLogs as FocusLog[]) : [];
      const previousRecord = (parsed.previousSnapshot ?? parsed.previousRecord) as FocusLog | undefined;
      const logsToRestore = previousLogs.length > 0 ? previousLogs : previousRecord?.id ? [previousRecord] : [];
      if (logsToRestore.length === 0) {
        return { ok: false, changedKeys: [], message: '专注记录恢复信息为空，暂时无法恢复' };
      }
      let nextLogs = draft.focusLogs ?? [];
      if (Array.isArray(parsed.createdIds) && parsed.createdIds.length > 0) {
        const removeCreated = new Set(
          parsed.createdIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
        );
        nextLogs = nextLogs.filter((l) => !removeCreated.has(l.id));
      }
      for (const prev of logsToRestore) {
        nextLogs = upsertEntityById(nextLogs, prev);
      }
      draft.focusLogs = nextLogs;
      draft.dailyStats = buildDailyStatsFromFocusLogs(nextLogs);
      const focusChangedKeys: Array<keyof DBData> = ['focusLogs', 'dailyStats'];
      if (Array.isArray(parsed.previousTasks) && parsed.previousTasks.length > 0) {
        let nextTasks = draft.tasks ?? [];
        for (const prevTask of parsed.previousTasks as Task[]) {
          if (prevTask?.id) nextTasks = upsertEntityById(nextTasks, prevTask);
        }
        draft.tasks = nextTasks;
        focusChangedKeys.push('tasks');
      }
      if (
        (Array.isArray(parsed.createdProgressIds) && parsed.createdProgressIds.length > 0)
        || (Array.isArray(parsed.previousProgressRecords) && parsed.previousProgressRecords.length > 0)
      ) {
        const removeIds = new Set(Array.isArray(parsed.createdProgressIds) ? parsed.createdProgressIds as string[] : []);
        let nextProgress = (draft.progressRecords ?? []).filter((r) => !removeIds.has(r.id));
        for (const prevRec of (Array.isArray(parsed.previousProgressRecords) ? parsed.previousProgressRecords as ProgressRecord[] : [])) {
          if (prevRec?.id) nextProgress = upsertEntityById(nextProgress, prevRec);
        }
        draft.progressRecords = nextProgress;
        focusChangedKeys.push('progressRecords');
      }
      if (
        (Array.isArray(parsed.createdHabitIds) && parsed.createdHabitIds.length > 0)
        || (Array.isArray(parsed.previousHabitRecords) && parsed.previousHabitRecords.length > 0)
      ) {
        const removeIds = new Set(Array.isArray(parsed.createdHabitIds) ? parsed.createdHabitIds as string[] : []);
        let nextHabits = (draft.habitRecords ?? []).filter((r) => !removeIds.has(r.id));
        for (const prevRec of (Array.isArray(parsed.previousHabitRecords) ? parsed.previousHabitRecords as DBData['habitRecords'] : [])) {
          if (prevRec?.id) nextHabits = upsertEntityById(nextHabits, prevRec);
        }
        draft.habitRecords = nextHabits;
        focusChangedKeys.push('habitRecords');
      }
      return { ok: true, changedKeys: focusChangedKeys, message: '已恢复专注记录' };
    }

    if (collectionKey === 'sleepRecords' && kind === 'batch-snapshot-restore') {
      const previousRecords = Array.isArray(parsed.previousSnapshots)
        ? (parsed.previousSnapshots as SleepRecord[])
        : Array.isArray(parsed.previousRecords)
          ? (parsed.previousRecords as SleepRecord[])
          : [];
      const createdIds = new Set(
        Array.isArray(parsed.createdIds)
          ? parsed.createdIds.filter((id): id is string => typeof id === 'string')
          : [],
      );
      let nextRecords = (draft.sleepRecords ?? []).filter((rec) => !createdIds.has(rec.id));
      for (const prev of previousRecords) {
        if (prev?.id) nextRecords = upsertEntityById(nextRecords, prev);
      }
      draft.sleepRecords = nextRecords;
      return { ok: true, changedKeys: ['sleepRecords'], message: '已撤销批量睡眠记录更新' };
    }

    if (collectionKey === 'courseExceptions' && kind === 'batch-snapshot-restore') {
      const previousRecords = Array.isArray(parsed.previousSnapshots)
        ? (parsed.previousSnapshots as CourseException[])
        : [];
      const createdIds = new Set(
        Array.isArray(parsed.createdIds)
          ? parsed.createdIds.filter((id): id is string => typeof id === 'string')
          : [],
      );
      let nextExceptions = (draft.courseExceptions ?? []).filter((item) => !createdIds.has(item.id));
      for (const prev of previousRecords) {
        if (prev?.id) nextExceptions = upsertEntityById(nextExceptions, prev);
      }
      draft.courseExceptions = nextExceptions;
      return { ok: true, changedKeys: ['courseExceptions'], message: '已撤销课程例外变更' };
    }

    if (
      collectionKey === 'semesters'
      && (kind === 'snapshot-restore' || kind === 'restore-soft-delete')
      && Array.isArray(parsed.previousSemesters)
    ) {
      let nextSemesters = draft.semesters ?? [];
      for (const prevSem of parsed.previousSemesters as Semester[]) {
        if (prevSem?.id) nextSemesters = upsertEntityById(nextSemesters, prevSem);
      }
      draft.semesters = nextSemesters;
      return {
        ok: true,
        changedKeys: ['semesters'],
        message: `已恢复${summary ? `：${summary}` : '修改前学期状态'}`,
      };
    }

    if (collectionKey === 'reflectionLetters' && (kind === 'snapshot-restore' || kind === 'restore-soft-delete')) {
      const prevLetter = (parsed.previousSnapshot ?? parsed.previousRecord) as ReflectionLetter | undefined;
      if (!prevLetter?.id) {
        return { ok: false, changedKeys: [], message: '缺少回顾信恢复信息，暂时无法恢复' };
      }
      draft.reflectionLetters = upsertEntityById(draft.reflectionLetters, prevLetter);
      const letterChangedKeys: Array<keyof DBData> = ['reflectionLetters'];
      if (typeof parsed.createdTaskId === 'string' && parsed.createdTaskId) {
        draft.tasks = (draft.tasks ?? []).filter((t) => t.id !== parsed.createdTaskId);
        letterChangedKeys.push('tasks');
      }
      return { ok: true, changedKeys: letterChangedKeys, message: '已撤销对每周回顾信的修改' };
    }

    if (kind === 'snapshot-restore' || kind === 'restore-soft-delete') {
      const propName = SNAPSHOT_FIELD_BY_DOMAIN[collectionKey] ?? 'previousRecord';
      const snapshot = (parsed.previousSnapshot ?? parsed[propName] ?? parsed.previousRecord) as
        | SleepRecord
        | DietRecord
        | DietFavorite
        | Habit
        | HabitRecord
        | WeeklyReview
        | ReflectionLetter
        | TaskOccurrenceRecord
        | Course
        | CourseException
        | Semester
        | Countdown
        | undefined;
      if (!snapshot?.id) {
        return { ok: false, changedKeys: [], message: '缺少修改前的记录内容，暂时无法恢复' };
      }
      if (collectionKey === 'semesters' && (snapshot as Semester).isCurrent === true) {
        const demoted = (draft.semesters ?? []).map((item) =>
          item.id !== snapshot.id && item.isCurrent && !item.deletedAt
            ? { ...item, isCurrent: false, updatedAt: nowIso }
            : item,
        );
        draft.semesters = upsertEntityById(demoted, snapshot as Semester);
      } else {
        (draft[collectionKey] as Array<{ id: string }>) = upsertEntityById(
          draft[collectionKey] as Array<{ id: string }> | undefined,
          snapshot,
        );
      }
      if (
        collectionKey === 'habits'
        && Array.isArray(parsed.previousHabitRecords)
        && parsed.previousHabitRecords.length > 0
      ) {
        let nextHabitRecords = draft.habitRecords ?? [];
        for (const prevRecord of parsed.previousHabitRecords as HabitRecord[]) {
          if (prevRecord?.id) {
            nextHabitRecords = upsertEntityById(nextHabitRecords, prevRecord);
          }
        }
        draft.habitRecords = nextHabitRecords;
        if (!changedKeys.includes('habitRecords')) {
          changedKeys.push('habitRecords');
        }
      }
      return {
        ok: true,
        changedKeys,
        message: `已恢复${summary ? `：${summary}` : '修改前数据'}`,
      };
    }
  }

  return { ok: false, changedKeys: [], message: '这项操作暂不支持自动撤销' };
};

const VALID_MEMORY_TYPES = new Set<MemoryType>(['episodic', 'semantic', 'procedural']);
const VALID_MEMORY_STATUSES = new Set<MemoryStatus>(['active', 'archived', 'invalidated']);
const VALID_MEMORY_AUTHORITIES = new Set<MemoryAuthority>([
  'user_explicit',
  'user_edited',
  'ai_inferred',
  'log_derived',
]);
const VALID_PRIVACY_LEVELS = new Set<PrivacyLevel>([
  'standard',
  'local_only',
  'excluded_from_ai',
]);

const executeMemoryUndoToken = (
  token: ParsedUndoToken,
  options: {
    memoryRepo?: AgentMemoryRepository | null;
    force: boolean;
    nowIso: string;
  },
): AgentUndoResult => {
  const { memoryRepo, force, nowIso } = options;
  if (!memoryRepo) {
    return { ok: false, message: '记忆仓库当前未初始化，暂时无法撤销记忆操作。' };
  }

  const memoryId = typeof token.memoryId === 'string' ? token.memoryId.trim() : '';
  if (!memoryId) {
    return { ok: false, message: '记忆撤销信息缺少目标标识，暂时无法撤销。' };
  }

  if (token.kind === 'memory-restore-soft-forget') {
    if (typeof memoryRepo.restoreForgottenMemoryItem !== 'function') {
      return { ok: false, message: '当前记忆仓库暂不支持撤销遗忘操作。' };
    }
    const previousStatus =
      typeof token.previousStatus === 'string'
      && VALID_MEMORY_STATUSES.has(token.previousStatus as MemoryStatus)
        ? (token.previousStatus as MemoryStatus)
        : 'active';
    const previousInvalidAt =
      typeof token.previousInvalidAt === 'string'
        ? token.previousInvalidAt
        : token.previousInvalidAt === null
          ? null
          : null;
    const expectedDeletedAt =
      typeof token.expectedPostWriteDeletedAt === 'string'
        ? token.expectedPostWriteDeletedAt
        : typeof token.deletedAt === 'string'
          ? token.deletedAt
          : undefined;

    const restored = memoryRepo.restoreForgottenMemoryItem(memoryId, {
      previousStatus,
      previousInvalidAt,
      ...(expectedDeletedAt !== undefined ? { expectedDeletedAt } : {}),
      force,
      actor: 'user',
      reason: 'User undid memory.forget',
      nowIso,
    });
    if (!restored.ok) {
      return {
        ok: false,
        ...(restored.conflict
          ? { conflict: true, conflictMessage: restored.message }
          : {}),
        message: restored.message,
      };
    }
    const safeTitle =
      restored.item.privacyLevel === 'standard' ? restored.item.title : null;
    return {
      ok: true,
      changedKeys: ['memoryItems'],
      message: safeTitle ? `已恢复被遗忘的记忆「${safeTitle}」` : '已恢复被遗忘的记忆',
    };
  }

  if (token.kind === 'memory-create-rollback') {
    const existing = memoryRepo.getMemoryItem(memoryId);
    if (!existing) {
      return { ok: false, message: '未找到要撤销的记忆条目，可能已经被删除了。' };
    }
    if (!force) {
      const expectedLastConfirmedAt =
        typeof token.expectedPostWriteLastConfirmedAt === 'string'
          ? token.expectedPostWriteLastConfirmedAt
          : null;
      const expectedHash =
        typeof token.expectedPostWriteHash === 'string'
          ? token.expectedPostWriteHash
          : null;
      if (
        (expectedLastConfirmedAt !== null && existing.lastConfirmedAt !== expectedLastConfirmedAt)
        || (expectedHash !== null && computeMemoryItemFingerprint(existing) !== expectedHash)
      ) {
        return {
          ok: false,
          conflict: true,
          conflictMessage: UNDO_POST_WRITE_CONFLICT_MESSAGE,
          message: UNDO_POST_WRITE_CONFLICT_MESSAGE,
        };
      }
    }

    const removed = memoryRepo.forgetMemoryItem(memoryId, {
      actor: 'user',
      reason: 'User undid memory creation',
      nowIso,
    });
    if (!removed) {
      return { ok: false, message: '未找到要撤销的记忆条目，可能已经被删除了。' };
    }
    const safeTitle = existing.privacyLevel === 'standard' ? existing.title : null;
    return {
      ok: true,
      changedKeys: ['memoryItems'],
      message: safeTitle ? `已撤销新建记忆「${safeTitle}」` : '已撤销新建记忆',
    };
  }

  if (token.kind === 'memory-snapshot-restore') {
    if (!isPlainRecord(token.previousSnapshot)) {
      return { ok: false, message: '缺少修改前的记忆内容快照，暂时无法恢复。' };
    }
    const existing = memoryRepo.getMemoryItem(memoryId);
    if (!existing) {
      return { ok: false, message: '未找到要恢复的记忆条目，可能已经被删除了。' };
    }
    if (!force) {
      const expectedLastConfirmedAt =
        typeof token.expectedPostWriteLastConfirmedAt === 'string'
          ? token.expectedPostWriteLastConfirmedAt
          : null;
      const expectedHash =
        typeof token.expectedPostWriteHash === 'string'
          ? token.expectedPostWriteHash
          : null;
      if (
        (expectedLastConfirmedAt !== null && existing.lastConfirmedAt !== expectedLastConfirmedAt)
        || (expectedHash !== null && computeMemoryItemFingerprint(existing) !== expectedHash)
      ) {
        return {
          ok: false,
          conflict: true,
          conflictMessage: UNDO_POST_WRITE_CONFLICT_MESSAGE,
          message: UNDO_POST_WRITE_CONFLICT_MESSAGE,
        };
      }
    }

    const snap = token.previousSnapshot;
    const restored = memoryRepo.updateMemoryItem(memoryId, {
      ...(typeof snap.memoryType === 'string' && VALID_MEMORY_TYPES.has(snap.memoryType as MemoryType)
        ? { memoryType: snap.memoryType as MemoryType }
        : {}),
      ...(typeof snap.domain === 'string' ? { domain: snap.domain } : {}),
      ...(typeof snap.title === 'string' ? { title: snap.title } : {}),
      ...(typeof snap.content === 'string' ? { content: snap.content } : {}),
      ...(Array.isArray(snap.tags)
        ? { tags: snap.tags.filter((tag): tag is string => typeof tag === 'string') }
        : {}),
      ...(typeof snap.validFrom === 'string' ? { validFrom: snap.validFrom } : {}),
      ...(snap.validTo === null || typeof snap.validTo === 'string'
        ? { validTo: snap.validTo }
        : {}),
      ...(typeof snap.status === 'string' && VALID_MEMORY_STATUSES.has(snap.status as MemoryStatus)
        ? { status: snap.status as MemoryStatus }
        : {}),
      ...(typeof snap.importance === 'number' && Number.isFinite(snap.importance)
        ? { importance: snap.importance }
        : {}),
      ...(typeof snap.confidence === 'number' && Number.isFinite(snap.confidence)
        ? { confidence: snap.confidence }
        : {}),
      ...(typeof snap.evidenceCount === 'number' && Number.isFinite(snap.evidenceCount)
        ? { evidenceCount: snap.evidenceCount }
        : {}),
      ...(snap.lastAccessedAt === null || typeof snap.lastAccessedAt === 'string'
        ? { lastAccessedAt: snap.lastAccessedAt }
        : {}),
      ...(typeof snap.lastConfirmedAt === 'string'
        ? { lastConfirmedAt: snap.lastConfirmedAt }
        : {}),
      ...(typeof snap.pinned === 'boolean' ? { pinned: snap.pinned } : {}),
      ...(typeof snap.authority === 'string'
        && VALID_MEMORY_AUTHORITIES.has(snap.authority as MemoryAuthority)
        ? { authority: snap.authority as MemoryAuthority }
        : {}),
      ...(typeof snap.privacyLevel === 'string'
        && VALID_PRIVACY_LEVELS.has(snap.privacyLevel as PrivacyLevel)
        ? { privacyLevel: snap.privacyLevel as PrivacyLevel }
        : {}),
      actor: 'user',
      reason: 'User undid memory.update',
      nowIso,
    });
    if (!restored) {
      return { ok: false, message: '未找到要恢复的记忆条目，可能已经被删除了。' };
    }
    const safeTitle = restored.privacyLevel === 'standard' ? restored.title : null;
    return {
      ok: true,
      changedKeys: ['memoryItems'],
      message: safeTitle ? `已恢复记忆「${safeTitle}」原有内容` : '已恢复记忆原有内容',
    };
  }

  return { ok: false, message: '这项记忆操作暂不支持自动撤销。' };
};

export const EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE =
  '导出图片文件在生成后已被修改或替换，为避免误删已拒绝删除。';

const isDriveOrFilesystemRootPath = (targetPath: string): boolean => {
  const trimmed = targetPath.trim();
  if (!trimmed) return true;
  if (/^[a-zA-Z]:[\\/]*$/.test(trimmed) || /^[\\/]+$/.test(trimmed)) {
    return true;
  }
  const resolved = path.resolve(trimmed);
  const parsed = path.parse(resolved);
  return parsed.root.toLowerCase() === resolved.toLowerCase();
};

const isUnsafeExportUndoPath = (
  candidatePath: string,
  userDataDir?: string,
): boolean => {
  if (!candidatePath || candidatePath.includes('\0') || isUncOrNetworkPath(candidatePath)) {
    return true;
  }
  if (!path.isAbsolute(candidatePath)) {
    return true;
  }
  if (isDriveOrFilesystemRootPath(candidatePath)) {
    return true;
  }
  if (path.extname(candidatePath).toLowerCase() !== '.png') {
    return true;
  }
  const parentDir = path.dirname(candidatePath);
  if (isDriveOrFilesystemRootPath(parentDir)) {
    return true;
  }
  if (process.platform !== 'win32') {
    const tmpRoot = path.resolve(os.tmpdir());
    const relToTmp = path.relative(tmpRoot, path.resolve(candidatePath));
    if (
      relToTmp === ''
      || (relToTmp !== '..' && !relToTmp.startsWith(`..${path.sep}`) && !path.isAbsolute(relToTmp))
    ) {
      return false;
    }
  }
  return (
    isSensitiveMediaPath(candidatePath, { userDataDir, allowUserDataMediaSubdir: false })
    || isSensitiveMediaPath(parentDir, { userDataDir, allowUserDataMediaSubdir: false })
  );
};

const parseExportImageDeleteUndoToken = (
  token: ParsedUndoToken,
): ExportImageDeleteUndoToken | null => {
  if (token.domain !== 'exportArtifacts' || token.kind !== 'export-image-delete') {
    return null;
  }
  const artifactId = typeof token.artifactId === 'string' ? token.artifactId.trim() : '';
  const filePath = typeof token.filePath === 'string' ? token.filePath.trim() : '';
  const expectedSha256 =
    typeof token.expectedSha256 === 'string' ? token.expectedSha256.trim().toLowerCase() : '';
  const expectedByteSize =
    typeof token.expectedByteSize === 'number'
    && Number.isInteger(token.expectedByteSize)
    && token.expectedByteSize >= 0
      ? token.expectedByteSize
      : -1;
  if (!artifactId || !filePath || !/^[a-f0-9]{64}$/.test(expectedSha256) || expectedByteSize < 0) {
    return null;
  }
  return {
    ...(token.version === 2 ? { version: 2 } : {}),
    domain: 'exportArtifacts',
    kind: 'export-image-delete',
    artifactId,
    filePath,
    expectedSha256,
    expectedByteSize,
  };
};

const executeExportArtifactUndoToken = async (
  rawToken: ParsedUndoToken,
  options: {
    deleteExportArtifact?: ExecuteAgentUndoDeps['deleteExportArtifact'];
    exportArtifactRegistry?: ExportArtifactRegistryLike | null;
    getUserDataDir?: () => string | undefined;
    force: boolean;
  },
): Promise<AgentUndoResult> => {
  const token = parseExportImageDeleteUndoToken(rawToken);
  if (!token) {
    return { ok: false, message: '导出图片撤销信息不完整或已损坏，无法安全撤销。' };
  }

  if (options.deleteExportArtifact) {
    return await options.deleteExportArtifact(token, options.force);
  }

  const userDataDir = options.getUserDataDir?.();

  if (options.exportArtifactRegistry?.safeDeleteByUndoToken) {
    const res = await options.exportArtifactRegistry.safeDeleteByUndoToken(token, {
      userDataDir,
      force: options.force,
    });
    return {
      ok: res.ok,
      message: res.message,
      ...(res.ok ? { changedKeys: ['exportArtifacts'] } : {}),
      ...(res.conflict
        ? { conflict: true, conflictMessage: res.conflictMessage ?? res.message }
        : {}),
    };
  }

  if (options.exportArtifactRegistry?.verifyFileMatchesArtifact) {
    const verified = await options.exportArtifactRegistry.verifyFileMatchesArtifact(
      token.artifactId,
      {
        expectedFilePath: token.filePath,
        expectedSha256: token.expectedSha256,
        expectedByteSize: token.expectedByteSize,
        userDataDir,
      },
    );
    if (!verified.ok) {
      const msg = verified.errorMessage || EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE;
      const isHashMismatch =
        verified.conflict === true
        || verified.errorCode === 'HASH_MISMATCH'
        || verified.errorCode === 'SIZE_MISMATCH'
        || verified.reason === 'hash_mismatch'
        || verified.reason === 'size_mismatch'
        || verified.reason === 'modified';
      return {
        ok: false,
        ...(isHashMismatch ? { conflict: true, conflictMessage: msg } : {}),
        message: msg,
      };
    }
    if (
      verified.sha256
      && verified.sha256.toLowerCase() !== token.expectedSha256
    ) {
      return {
        ok: false,
        conflict: true,
        conflictMessage: EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE,
        message: EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE,
      };
    }
  }

  if (isUnsafeExportUndoPath(token.filePath, userDataDir)) {
    return {
      ok: false,
      message: '导出图片路径不在安全允许范围内（非受管 PNG 文件或位于敏感目录），已拒绝删除。',
    };
  }

  let lstatInfo: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    lstatInfo = await fs.lstat(token.filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return { ok: false, message: '未找到要撤销的导出图片文件，可能已被移动或删除。' };
    }
    throw error;
  }

  if (lstatInfo.isSymbolicLink() || !lstatInfo.isFile()) {
    return {
      ok: false,
      message: '目标路径不是普通 PNG 文件（检测到符号链接或目录），已出于安全原因拒绝删除。',
    };
  }

  const realTargetPath = await fs.realpath(token.filePath);
  if (isUnsafeExportUndoPath(realTargetPath, userDataDir)) {
    return {
      ok: false,
      message: '目标文件真实路径位于受保护目录或非 PNG 文件，已拒绝删除。',
    };
  }

  const fileBytes = await fs.readFile(token.filePath);
  const actualSha256 = createHash('sha256').update(fileBytes).digest('hex').toLowerCase();
  if (
    actualSha256 !== token.expectedSha256
    || fileBytes.byteLength !== token.expectedByteSize
  ) {
    if (!options.force) {
      return {
        ok: false,
        conflict: true,
        conflictMessage: EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE,
        message: EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE,
      };
    }
  }

  await fs.unlink(token.filePath);
  if (options.exportArtifactRegistry?.removeById) {
    await options.exportArtifactRegistry.removeById(token.artifactId);
  } else if (options.exportArtifactRegistry?.remove) {
    await options.exportArtifactRegistry.remove(token.artifactId);
  }

  return {
    ok: true,
    changedKeys: ['exportArtifacts'],
    message: `已撤销并删除导出的总结图片「${path.basename(token.filePath)}」`,
  };
};

/**
 * 在主进程单事务内执行 writeTools / memoryTools / notesTools / focusControlTools / summaryTools 产出的结构化 undoToken 撤销操作。
 */
export const executeAgentUndoToken = async (
  input: AgentUndoInput,
  deps: ExecuteAgentUndoDeps,
): Promise<AgentUndoResult> => {
  const nowIso = deps.now?.() ?? new Date().toISOString();
  const parsed = parseUndoToken(input.undoToken);
  if (!parsed) {
    return { ok: false, message: '撤销信息无效或已失效，暂时无法撤销' };
  }

  if (parsed.domain === 'exportArtifacts') {
    try {
      return await executeExportArtifactUndoToken(parsed, {
        deleteExportArtifact: deps.deleteExportArtifact,
        exportArtifactRegistry: deps.exportArtifactRegistry,
        getUserDataDir: deps.getUserDataDir,
        force: input.force === true,
      });
    } catch (error) {
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(error, '撤销导出图片失败，请稍后重试'),
      };
    }
  }

  if (parsed.domain === 'memoryItems') {
    try {
      return await executeMemoryUndoToken(parsed, {
        memoryRepo: deps.memoryRepo,
        force: input.force === true,
        nowIso,
      });
    } catch (error) {
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(error, '撤销记忆操作失败，请稍后重试'),
      };
    }
  }

  if (parsed.domain === 'notes') {
    try {
      return await executeNotesUndoToken(parsed, {
        getNotesRoot: deps.getNotesRoot,
        ftsRepo: deps.ftsRepo,
        onNotesMutated: deps.onNotesMutated,
        force: input.force === true,
        nowIso,
      });
    } catch (error) {
      return {
        ok: false,
        message: toUserFriendlyErrorMessage(error, '撤销笔记操作失败，请稍后重试'),
      };
    }
  }

  let pendingJournalSync: { date: string; entry: DailyJournal | undefined } | null = null;
  let undoResult: AgentUndoResult;
  try {
    undoResult = await deps.mutateDB((draft) => {
      const res = applyAgentUndoTokenToDraft(draft, input.undoToken, nowIso, input.summary, {
        force: input.force === true,
      });
      if (res.ok && res.journalSync) {
        pendingJournalSync = res.journalSync;
      }
      return {
        changedKeys: res.changedKeys,
        result: {
          ok: res.ok,
          ...(res.conflict
            ? { conflict: true, conflictMessage: res.conflictMessage ?? res.message }
            : {}),
          ...(res.changedKeys.length > 0 ? { changedKeys: res.changedKeys } : {}),
          message: res.message,
        },
      };
    });
  } catch (error) {
    return {
      ok: false,
      message: toUserFriendlyErrorMessage(error, '撤销操作失败，请稍后重试'),
    };
  }

  if (undoResult.ok && !undoResult.conflict && pendingJournalSync && deps.syncJournalMirror) {
    const syncPayload = pendingJournalSync as { date: string; entry: DailyJournal | undefined };
    try {
      await deps.syncJournalMirror(syncPayload.date, syncPayload.entry);
    } catch (error) {
      const safeMsg = toUserFriendlyErrorMessage(error, '日记镜像目录同步未完成');
      console.warn('[agentUndo] syncJournalMirror failed after DB undo:', safeMsg);
      return {
        ...undoResult,
        ok: true,
        message: `${undoResult.message}（提示：记录已撤销，但日记镜像目录同步失败：${safeMsg}）`,
      };
    }
  }

  return undoResult;
};

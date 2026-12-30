// electron/ai/tools/undoTypes.ts
// 全工具统一的强类型撤销令牌契约（DB / Notes / Memory / Focus 同源）。
// 已与运行时 `writeTools.ts` / `agentUndo.ts` / `notesTools.ts` / `notesUndo.ts` / `memoryTools.ts` 字段完全对齐。

import type {
  AppSettings,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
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
import type {
  MemoryAuthority,
  MemoryStatus,
  MemoryType,
  PrivacyLevel,
} from '../../storage/agentMemoryRepository';

export type UndoArrayEntityDomain =
  | 'tasks'
  | 'taskOccurrences'
  | 'sleepRecords'
  | 'dietRecords'
  | 'dietFavorites'
  | 'habits'
  | 'habitRecords'
  | 'focusLogs'
  | 'weeklyReviews'
  | 'reflectionLetters'
  | 'courses'
  | 'courseExceptions'
  | 'semesters'
  | 'countdowns';

export type UndoDbDomain =
  | UndoArrayEntityDomain
  | 'progressRecords'
  | 'journals'
  | 'waterRecords'
  | 'settings';

export type UndoTokenDomain = UndoDbDomain | 'notes' | 'memoryItems' | 'exportArtifacts';

export type UndoFingerprintCollectionKey = UndoArrayEntityDomain | 'progressRecords';

export interface UndoEntityFingerprint {
  collection: UndoFingerprintCollectionKey;
  id: string;
  exists: boolean;
  updatedAt: string | null;
  deletedAt: string | null;
  hash: string | null;
}

export interface UndoJournalFingerprint {
  date: string;
  exists: boolean;
  updatedAt: string | null;
  hash: string | null;
}

export interface UndoWaterFingerprint {
  date: string;
  recordId?: string;
  exists: boolean;
  hash: string | null;
  defaultGoal?: number | null;
}

export interface UndoSettingsFingerprint {
  mode: 'patch' | 'snapshot';
  paths?: string[][];
  hash: string;
}

export interface UndoPostWriteCheck {
  version: 1;
  entities?: UndoEntityFingerprint[];
  journal?: UndoJournalFingerprint;
  water?: UndoWaterFingerprint;
  settings?: UndoSettingsFingerprint;
}

export type UndoEntityRecord =
  | Task
  | TaskOccurrenceRecord
  | SleepRecord
  | DietRecord
  | DietFavorite
  | Habit
  | HabitRecord
  | FocusLog
  | WeeklyReview
  | ReflectionLetter
  | Course
  | CourseException
  | Semester
  | Countdown
  | ProgressRecord;

interface BaseUndoToken {
  version?: 2;
  postWriteCheck?: UndoPostWriteCheck;
}

/** 任务复合写入产生的关联副表回滚载体（供 create-rollback / restore-fields / snapshot-restore / batch 复用）。 */
export interface TaskUndoExtraRestoreFields {
  createdId?: string;
  createdProgressRecordId?: string;
  createdProgressIds?: string[];
  previousProgressRecords?: ProgressRecord[];
  createdTaskOccurrenceIds?: string[];
  previousTaskOccurrences?: TaskOccurrenceRecord[];
}

// ── DB 域强类型撤销令牌 ──────────────────────────────────────────

export interface CreateRollbackUndoToken extends BaseUndoToken, TaskUndoExtraRestoreFields {
  domain: UndoArrayEntityDomain | 'progressRecords' | 'waterRecords';
  kind: 'create-rollback';
  entityId?: string;
  createdIds?: string[];
  date?: string;
  recordId?: string;
  intakeId?: string;
  previousGoal?: number;
  previousSemesters?: Semester[];
  previousTasks?: Task[];
  createdHabitIds?: string[];
  previousHabitRecords?: HabitRecord[];
  createdTaskIds?: string[];
}

export interface SnapshotRestoreUndoToken extends BaseUndoToken, TaskUndoExtraRestoreFields {
  domain: UndoArrayEntityDomain | 'progressRecords' | 'journals' | 'waterRecords' | 'settings';
  kind: 'snapshot-restore' | 'restore-soft-delete';
  /** Stage 2 规范字段：统一承载修改前快照（替代 9 种散落 previous* 字段）。 */
  previousSnapshot?: UndoEntityRecord | DailyJournal | DailyWater | AppSettings | null;
  entityId?: string;
  recordId?: string;
  date?: string;
  previousUpdatedAt?: string | null;
  previousDeletedAt?: string | null;
  createdIds?: string[];
  createdTaskId?: string;
  previousTask?: Task;
  previousTasks?: Task[];
  previousLogs?: FocusLog[];
  previousSemesters?: Semester[];
  previousHabitRecords?: HabitRecord[];
  createdHabitIds?: string[];
  previousDefaultGoal?: number;
  /** 历史兼容字段（Stage 2 迁移完成后统一收敛为 `previousSnapshot`）。 */
  previousRecord?: unknown;
  previousJournal?: DailyJournal | null;
  previousWater?: DailyWater | null;
  previousSettings?: AppSettings;
  previousHabit?: Habit;
  previousReview?: WeeklyReview;
  previousCourse?: Course;
  previousCourseException?: CourseException;
  previousSemester?: Semester;
  previousCountdown?: Countdown;
}

export interface RestoreFieldsUndoToken extends BaseUndoToken, TaskUndoExtraRestoreFields {
  domain: 'tasks';
  kind: 'restore-fields';
  entityId: string;
  previousFields: Record<string, unknown>;
  unsetFields?: string[];
  previousUpdatedAt?: string | null;
}

export interface BatchRestoreFieldItem {
  taskId?: string;
  entityId?: string;
  previousFields?: Record<string, unknown>;
  unsetFields?: string[];
  planDate?: string;
  startDate?: string;
  startTime?: string;
  endTime?: string;
  updatedAt?: string | null;
  previousPlanDate?: string;
  previousStartTime?: string;
  previousEndTime?: string;
  previousUpdatedAt?: string | null;
}

export interface BatchRestoreFieldsUndoToken extends BaseUndoToken, TaskUndoExtraRestoreFields {
  domain: 'tasks';
  kind: 'batch-restore-fields';
  items: BatchRestoreFieldItem[];
}

export interface BatchSnapshotRestoreUndoToken extends BaseUndoToken, TaskUndoExtraRestoreFields {
  domain: 'tasks' | 'sleepRecords' | 'courseExceptions';
  kind: 'batch-snapshot-restore';
  previousSnapshots?: Array<Task | SleepRecord | CourseException>;
  previousTasks?: Task[];
  previousRecords?: SleepRecord[];
  createdIds?: string[];
}

export interface JournalAppendUndoToken extends BaseUndoToken {
  domain: 'journals';
  kind: 'journal.appendDailySummary';
  date: string;
  existed?: boolean;
  previousLifeLog?: string;
  previousShowInLibrary?: boolean;
  previousUpdatedAt?: string | null;
  appendText?: string;
  previousJournal?: DailyJournal | null;
  previousSnapshot?: DailyJournal | null;
}

export interface WaterIntakeRestoreUndoToken extends BaseUndoToken {
  domain: 'waterRecords';
  kind: 'restore-water-intake';
  date: string;
  intake?: WaterIntake;
  previousWater?: DailyWater | null;
  previousSnapshot?: DailyWater | null;
}

export interface SettingsPatchRestoreUndoToken extends BaseUndoToken {
  domain: 'settings';
  kind: 'patch-restore';
  previousPatch: Record<string, unknown>;
  touchedPaths?: string[][];
}

export type DbUndoToken =
  | CreateRollbackUndoToken
  | SnapshotRestoreUndoToken
  | RestoreFieldsUndoToken
  | BatchRestoreFieldsUndoToken
  | BatchSnapshotRestoreUndoToken
  | JournalAppendUndoToken
  | WaterIntakeRestoreUndoToken
  | SettingsPatchRestoreUndoToken;

// ── Memory 域强类型撤销令牌 ──────────────────────────────────────

export interface MemoryItemSnapshotPayload {
  memoryType?: MemoryType;
  domain?: string;
  title?: string;
  content?: string;
  tags?: string[];
  validFrom?: string;
  validTo?: string | null;
  status?: MemoryStatus;
  importance?: number;
  confidence?: number;
  evidenceCount?: number;
  lastAccessedAt?: string | null;
  lastConfirmedAt?: string;
  pinned?: boolean;
  authority?: MemoryAuthority;
  privacyLevel?: PrivacyLevel;
}

export interface MemoryCreateRollbackUndoToken extends BaseUndoToken {
  domain: 'memoryItems';
  kind: 'memory-create-rollback';
  memoryId: string;
  expectedPostWriteLastConfirmedAt?: string | null;
  expectedPostWriteHash?: string | null;
}

export interface MemoryRestoreSoftForgetUndoToken extends BaseUndoToken {
  domain: 'memoryItems';
  kind: 'memory-restore-soft-forget';
  memoryId: string;
  previousStatus?: MemoryStatus;
  previousInvalidAt?: string | null;
  expectedPostWriteDeletedAt?: string | null;
  deletedAt?: string | null;
}

export interface MemorySnapshotRestoreUndoToken extends BaseUndoToken {
  domain: 'memoryItems';
  kind: 'memory-snapshot-restore';
  memoryId: string;
  previousSnapshot: MemoryItemSnapshotPayload;
  expectedPostWriteLastConfirmedAt?: string | null;
  expectedPostWriteHash?: string | null;
}

export type MemoryUndoToken =
  | MemoryCreateRollbackUndoToken
  | MemoryRestoreSoftForgetUndoToken
  | MemorySnapshotRestoreUndoToken;

// ── Notes 域强类型撤销令牌 ───────────────────────────────────────

export interface NotesFileHashEntry {
  relativePath: string;
  contentHash: string;
}

export interface NotesCreateRollbackUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-create-rollback';
  relativePath: string;
  expectedPostWriteHash?: string | null;
}

export interface NotesRestoreContentUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-restore-content';
  relativePath: string;
  /** 小文件内联原始内容与大文件 sidecar 快照二选一。 */
  previousContent?: string;
  previousContentSnapshotId?: string;
  expectedPostWriteHash?: string | null;
}

export interface NotesRestoreMetaUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-restore-meta';
  relativePath: string;
  previousMeta: { tags: string[]; starred?: boolean } | null;
  expectedPostWriteMeta?: { tags: string[]; starred?: boolean } | null;
}

export interface NotesDeleteEmptyDirUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-delete-empty-dir';
  relativePath: string;
}

export interface NotesRevertPathUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-revert-path';
  sourcePath: string;
  targetPath: string;
  movedType?: 'file' | 'directory';
  previousMetaDocs?: Record<string, { tags: string[]; starred?: boolean }>;
  expectedPostWriteFiles?: NotesFileHashEntry[];
}

export interface NotesRestoreTrashUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-restore-trash';
  trashId: string;
  relativePath?: string;
  targetType?: 'file' | 'directory';
}

export interface NotesRedeleteRestoredUndoToken extends BaseUndoToken {
  domain: 'notes';
  kind: 'notes-redelete-restored';
  trashId?: string;
  relativePath: string;
  originalTrashRelativePath?: string;
  targetType?: 'file' | 'directory';
  expectedPostWriteFiles?: NotesFileHashEntry[];
}

export type NotesUndoToken =
  | NotesCreateRollbackUndoToken
  | NotesRestoreContentUndoToken
  | NotesRestoreMetaUndoToken
  | NotesDeleteEmptyDirUndoToken
  | NotesRevertPathUndoToken
  | NotesRestoreTrashUndoToken
  | NotesRedeleteRestoredUndoToken;

// ── Export Artifacts 域强类型撤销令牌 ────────────────────────────

export interface ExportImageDeleteUndoToken extends BaseUndoToken {
  domain: 'exportArtifacts';
  kind: 'export-image-delete';
  artifactId: string;
  filePath: string;
  expectedSha256: string;
  expectedByteSize: number;
}

export type ExportArtifactUndoToken = ExportImageDeleteUndoToken;

export type TypedUndoToken =
  | DbUndoToken
  | MemoryUndoToken
  | NotesUndoToken
  | ExportArtifactUndoToken;

export const serializeTypedUndoToken = (token: TypedUndoToken): string => JSON.stringify(token);

export const parseTypedUndoToken = (raw: string): TypedUndoToken | null => {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed
      || typeof parsed !== 'object'
      || Array.isArray(parsed)
      || typeof (parsed as Record<string, unknown>).kind !== 'string'
      || typeof (parsed as Record<string, unknown>).domain !== 'string'
    ) {
      return null;
    }
    return parsed as TypedUndoToken;
  } catch {
    return null;
  }
};

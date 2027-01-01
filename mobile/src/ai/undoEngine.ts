import type {
  MobileArrayCollectionKey,
  MobileArrayCollectionMap,
  MobileNoteMeta,
} from '@/contracts/MobilePlatformAdapter';
import type {
  AgentUndoResult,
  AppSettings,
  DailyJournal,
  MemoryItemView,
  ProfileAuthority,
  UserProfileFieldView,
} from '@/shared/desktopCore';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';
import type { ArrayCollectionItem } from '@/storage/collectionRepository';
import { getOwnRecordValue } from './toolTypes';

export interface NotesTrashEntry {
  path: string;
  content: string;
  meta?: MobileNoteMeta | null;
  deletedAt: string;
}

export type UndoOperation =
  | {
      kind: 'entity';
      collection: MobileArrayCollectionKey;
      entityId: string;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
    }
  | {
      kind: 'journal';
      date: string;
      before: DailyJournal | null;
      after: DailyJournal | null;
    }
  | {
      kind: 'settings';
      before: AppSettings;
      after: AppSettings;
    }
  | {
      kind: 'note';
      path: string;
      beforeContent: string | null;
      afterContent: string | null;
      afterSha256: string | null;
    }
  | {
      kind: 'noteMeta';
      path: string;
      before: MobileNoteMeta | null;
      after: MobileNoteMeta | null;
    }
  | {
      kind: 'noteTrash';
      trashId: string;
      before: NotesTrashEntry | null;
      after: NotesTrashEntry | null;
    }
  | {
      kind: 'memory';
      memoryId: string;
      mode: 'create' | 'forget' | 'update';
      beforeSnapshot?: MemoryItemView | null;
      afterSnapshot?: MemoryItemView | null;
      beforeTitle?: string;
      beforeContent?: string;
      beforePinned?: boolean;
      beforeStatus?: 'active' | 'archived' | 'invalidated';
      afterUpdatedAt?: string | null;
    }
  | {
      kind: 'profile';
      fieldKey: string;
      before: UserProfileFieldView | null;
      afterUpdatedAt: string;
      afterValueText?: string;
      afterAuthority?: ProfileAuthority;
    };

export interface UndoEntry {
  token: string;
  toolName: string;
  summary: string;
  createdAt: string;
  operations: UndoOperation[];
  undone: boolean;
}

export interface UndoEngine {
  register: (input: {
    toolName: string;
    summary: string;
    createdAt: string;
    operations: UndoOperation[];
  }) => string;
  undo: (token: string, force?: boolean) => Promise<AgentUndoResult>;
  getEntry: (token: string) => UndoEntry | null;
  listEntries: () => UndoEntry[];
  clear: () => void;
}

const cloneJson = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const normalizeIsoInstant = (value: string): string => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
};

const readRecencyToken = (record: unknown): string | null => {
  if (!record || typeof record !== 'object') {
    return null;
  }
  const obj = record as Record<string, unknown>;
  for (const key of ['updatedAt', 'deletedAt', 'createdAt']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return normalizeIsoInstant(val);
    }
  }
  return null;
};

const normalizeEntityTimestamps = (record: Record<string, unknown>): Record<string, unknown> => {
  const next: Record<string, unknown> = { ...record };
  for (const key of ['updatedAt', 'deletedAt', 'createdAt']) {
    const val = next[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      next[key] = normalizeIsoInstant(val);
    }
  }
  return next;
};

const hasEntityConflict = (
  current: Record<string, unknown> | null,
  expectedAfter: Record<string, unknown> | null,
): boolean => {
  if (expectedAfter === null) {
    return current !== null;
  }
  if (current === null) {
    return true;
  }
  const curVersion = readRecencyToken(current);
  const expVersion = readRecencyToken(expectedAfter);
  if (curVersion && expVersion && curVersion !== expVersion) {
    return true;
  }
  return (
    JSON.stringify(normalizeEntityTimestamps(current))
    !== JSON.stringify(normalizeEntityTimestamps(expectedAfter))
  );
};

const memorySnapshotSignature = (mem: MemoryItemView | null): string | null => {
  if (!mem) return null;
  return JSON.stringify({
    title: mem.title,
    content: mem.content,
    pinned: mem.pinned,
    status: mem.status,
    domain: mem.domain,
    tags: mem.tags,
    invalidAt: mem.invalidAt ?? null,
    supersededBy: mem.supersededBy ?? null,
    lastConfirmedAt: mem.lastConfirmedAt,
  });
};

/**
 * 逆操作撤销日志引擎（覆盖 Tier A 自动执行与已审批恢复的 Tier B 写入，支持 OCC 冲突保护与 force 强制撤销）。
 */
export const createUndoEngine = (
  internals: SqlitePlatformAdapterInternals,
  now?: () => string,
  notesTrash?: Map<string, NotesTrashEntry>,
): UndoEngine => {
  const entries = new Map<string, UndoEntry>();
  const getNowIso = now ?? (() => new Date().toISOString());
  let sequence = 0;

  const checkOperationConflict = async (op: UndoOperation): Promise<string | null> => {
    switch (op.kind) {
      case 'entity': {
        const current = await internals.collections.getEntityById(op.collection, op.entityId);
        const curRecord = current ? (current as unknown as Record<string, unknown>) : null;
        if (hasEntityConflict(curRecord, op.after)) {
          return `记录 ${op.collection}/${op.entityId} 在操作后已被再次修改`;
        }
        return null;
      }
      case 'journal': {
        const journals = await internals.collections.getJournals();
        const cur = journals[op.date] ?? null;
        if (JSON.stringify(cur) !== JSON.stringify(op.after)) {
          return `日记 ${op.date} 在操作后已被手动修改`;
        }
        return null;
      }
      case 'settings': {
        const currentSettings = await internals.collections.getSettings();
        if (JSON.stringify(currentSettings) !== JSON.stringify(op.after)) {
          return '系统设置在操作后已发生其他变动';
        }
        return null;
      }
      case 'note': {
        const currentNote = await internals.notesFs.readNote(op.path);
        const curHash = currentNote?.sha256 ?? null;
        if (curHash !== op.afterSha256) {
          return `笔记「${op.path}」在操作后已被编辑或删除`;
        }
        return null;
      }
      case 'noteMeta': {
        const allMeta = await internals.notesFs.readMeta();
        const cur = getOwnRecordValue(allMeta, op.path) ?? null;
        if (JSON.stringify(cur) !== JSON.stringify(op.after)) {
          return `笔记元信息「${op.path}」在操作后已被修改`;
        }
        return null;
      }
      case 'noteTrash': {
        if (!notesTrash) {
          return null;
        }
        const cur = notesTrash.get(op.trashId) ?? null;
        if (JSON.stringify(cur) !== JSON.stringify(op.after)) {
          return `笔记回收站条目 ${op.trashId} 在操作后已发生变动`;
        }
        return null;
      }
      case 'memory': {
        const currentMem = await internals.aiMemory.getMemoryItem(op.memoryId, {
          includeDeleted: true,
        });
        if (op.afterSnapshot !== undefined) {
          if (memorySnapshotSignature(currentMem) !== memorySnapshotSignature(op.afterSnapshot)) {
            return `记忆 ${op.memoryId} 在操作后已被再次修改`;
          }
          return null;
        }
        if (op.mode === 'update' && op.afterUpdatedAt && currentMem?.lastConfirmedAt !== op.afterUpdatedAt) {
          return `记忆 ${op.memoryId} 在操作后已被再次修改`;
        }
        return null;
      }
      case 'profile': {
        const currentField = await internals.aiMemory.getProfileField(op.fieldKey);
        if (!currentField) {
          return `画像字段「${op.fieldKey}」在操作后已被移除`;
        }
        if (currentField.authority === 'user_locked' && op.before?.authority !== 'user_locked') {
          return `画像字段「${op.fieldKey}」已被你锁定，撤销不会解除锁定`;
        }
        if (currentField.updatedAt !== op.afterUpdatedAt) {
          return `画像字段「${op.fieldKey}」在操作后已被再次修改`;
        }
        if (op.afterValueText !== undefined && currentField.valueText !== op.afterValueText) {
          return `画像字段「${op.fieldKey}」的内容在操作后已被修改`;
        }
        if (op.afterAuthority !== undefined && currentField.authority !== op.afterAuthority) {
          return `画像字段「${op.fieldKey}」的权限状态在操作后已被修改`;
        }
        return null;
      }
    }
  };

  const revertOperation = async (op: UndoOperation): Promise<string> => {
    const nowIso = getNowIso();
    switch (op.kind) {
      case 'entity': {
        if (op.before === null) {
          await internals.collections.softDeleteEntity(
            op.collection,
            op.entityId,
            nowIso,
          );
        } else {
          await internals.collections.upsertEntity(
            op.collection,
            cloneJson(op.before) as unknown as ArrayCollectionItem<typeof op.collection>,
          );
        }
        internals.emitChange(op.collection, op.entityId);
        return `${op.collection}:${op.entityId}`;
      }
      case 'journal': {
        if (op.before === null) {
          await internals.collections.upsertJournal(op.date, {
            date: op.date,
            lifeLog: '',
            mood: undefined,
            starred: false,
            showInLibrary: false,
            updatedAt: nowIso,
          });
        } else {
          await internals.collections.upsertJournal(op.date, cloneJson(op.before));
        }
        internals.emitChange('journals', op.date);
        return `journals:${op.date}`;
      }
      case 'settings': {
        await internals.collections.updateSettings(op.before);
        internals.emitChange('settings');
        return 'settings';
      }
      case 'note': {
        if (op.beforeContent === null) {
          await internals.notesFs.deleteNote(op.path);
        } else {
          await internals.notesFs.writeNote(op.path, op.beforeContent);
        }
        internals.emitChange('notes', op.path);
        return `notes:${op.path}`;
      }
      case 'noteMeta': {
        await internals.notesFs.writeMeta(op.path, op.before ? cloneJson(op.before) : null);
        internals.emitChange('notes', op.path);
        return `notes-meta:${op.path}`;
      }
      case 'noteTrash': {
        if (notesTrash) {
          if (op.before === null) {
            notesTrash.delete(op.trashId);
          } else {
            notesTrash.set(op.trashId, cloneJson(op.before));
          }
        }
        return `notes-trash:${op.trashId}`;
      }
      case 'memory': {
        if (op.mode === 'create') {
          await internals.aiMemory.forgetMemoryItem(op.memoryId, {
            soft: true,
            reason: 'undo_create',
            actor: 'user',
            nowIso,
          });
        } else if (op.mode === 'forget') {
          await internals.aiMemory.restoreMemoryItem(op.memoryId, nowIso);
        } else if (op.beforeSnapshot) {
          await internals.aiMemory.updateMemoryItem(op.memoryId, {
            memoryType: op.beforeSnapshot.memoryType,
            domain: op.beforeSnapshot.domain,
            title: op.beforeSnapshot.title,
            content: op.beforeSnapshot.content,
            segmentedText: op.beforeSnapshot.segmentedText,
            tags: op.beforeSnapshot.tags,
            validFrom: op.beforeSnapshot.validFrom,
            validTo: op.beforeSnapshot.validTo,
            status: op.beforeSnapshot.status,
            importance: op.beforeSnapshot.importance,
            confidence: op.beforeSnapshot.confidence,
            pinned: op.beforeSnapshot.pinned,
            authority: op.beforeSnapshot.authority,
            privacyLevel: op.beforeSnapshot.privacyLevel,
            lastConfirmedAt: op.beforeSnapshot.lastConfirmedAt,
            actor: 'user',
            reason: 'undo_update',
            nowIso,
          });
        } else {
          await internals.aiMemory.updateMemoryItem(op.memoryId, {
            ...(op.beforeTitle !== undefined ? { title: op.beforeTitle } : {}),
            ...(op.beforeContent !== undefined ? { content: op.beforeContent } : {}),
            ...(op.beforePinned !== undefined ? { pinned: op.beforePinned } : {}),
            ...(op.beforeStatus !== undefined ? { status: op.beforeStatus } : {}),
            actor: 'user',
            reason: 'undo_update',
            nowIso,
          });
        }
        internals.emitChange('memory', op.memoryId);
        return `memory:${op.memoryId}`;
      }
      case 'profile': {
        if (op.before) {
          const current = await internals.aiMemory.getProfileField(op.fieldKey);
          const safeAuthority: ProfileAuthority =
            current?.authority === 'user_locked' ? 'user_locked' : op.before.authority;
          await internals.aiMemory.upsertProfileField({
            fieldKey: op.before.fieldKey,
            category: op.before.category,
            label: op.before.label,
            valueText: op.before.valueText,
            actor: 'user',
            authority: safeAuthority,
            confidence: op.before.confidence,
            evidenceCount: op.before.evidenceCount,
            evidenceRefs: op.before.evidenceRefs,
            privacyLevel: op.before.privacyLevel,
            reason: 'undo_profile_update',
            nowIso,
          });
        }
        internals.emitChange('memory', op.fieldKey);
        return `profile:${op.fieldKey}`;
      }
    }
  };

  return {
    register(input) {
      sequence += 1;
      const token = `undo-${sequence}-${input.toolName.replace(/\./g, '-')}`;
      entries.set(token, {
        token,
        toolName: input.toolName,
        summary: input.summary,
        createdAt: input.createdAt,
        operations: input.operations.map((op) => cloneJson(op)),
        undone: false,
      });
      return token;
    },

    async undo(token, force = false) {
      const entry = entries.get(token);
      if (!entry) {
        return {
          ok: false,
          message: '未找到对应的撤销凭证，可能已过期或已被清理。',
        };
      }
      if (entry.undone) {
        return {
          ok: false,
          message: '这条操作已经撤销过了，无需重复撤销。',
        };
      }

      if (!force) {
        for (const op of entry.operations) {
          const conflictReason = await checkOperationConflict(op);
          if (conflictReason) {
            return {
              ok: false,
              conflict: true,
              conflictMessage: `${conflictReason}。确认仍要强制恢复到操作前的状态吗？`,
              message: '检测到后续手动修改，已暂停自动撤销以防覆盖你的内容。',
            };
          }
        }
      }

      const changedKeys: string[] = [];
      for (let i = entry.operations.length - 1; i >= 0; i -= 1) {
        const key = await revertOperation(entry.operations[i]);
        changedKeys.push(key);
      }
      entry.undone = true;

      return {
        ok: true,
        message: `已撤销：${entry.summary}`,
        changedKeys,
      };
    },

    getEntry(token) {
      return entries.get(token) ?? null;
    },

    listEntries() {
      return [...entries.values()];
    },

    clear() {
      entries.clear();
    },
  };
};

export const createEntityUndoOp = <K extends MobileArrayCollectionKey>(
  collection: K,
  entityId: string,
  before: MobileArrayCollectionMap[K] | null,
  after: MobileArrayCollectionMap[K] | null,
): UndoOperation => ({
  kind: 'entity',
  collection,
  entityId,
  before: before ? cloneJson(before as unknown as Record<string, unknown>) : null,
  after: after ? cloneJson(after as unknown as Record<string, unknown>) : null,
});

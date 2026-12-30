import { v4 as uuidv4 } from 'uuid';
import type {
  AIReflectionOperationDigest,
  ReflectionLetter,
  ReflectionLetterAction,
} from '../types';
import {
  reflectionLetterRepository,
  type ReflectionLetterRepository,
} from '../repositories/reflectionLetterRepository';
import { isDBGenerationConflictError } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { readCollectionGeneration } from '../repositories/appRepository';
import { isValidCalendarDate } from '../utils/logicalDate';
import { enqueueCollectionOp } from '../utils/commandQueue';

export interface SaveReflectionLetterInput {
  /** 可选显式 id（对话式生成由编排器预先分配，供提案/消息块引用）；缺省时新建自增。 */
  id?: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  providerModel?: string;
  observations: ReflectionLetter['observations'];
  suggestedAction: Pick<ReflectionLetterAction, 'title' | 'note'>;
  lastWeekReview?: ReflectionLetter['lastWeekReview'];
  encouragement: string;
  derivedFrom: string[];
  aiOperationDigest?: AIReflectionOperationDigest;
}

export interface SaveReflectionLetterResult {
  letter: ReflectionLetter;
  letters: ReflectionLetter[];
  created: boolean;
}

export interface UpdateReflectionLetterActionExpected {
  status?: ReflectionLetterAction['status'];
  confirmedTaskId?: string;
  actionExecutionId?: string;
  generatedAt?: string;
  updatedAt?: string;
}

export interface UpdateReflectionLetterActionResult {
  changed: boolean;
  letter?: ReflectionLetter;
  reason?: 'not_found' | 'stale';
}

export interface ReflectionLetterCommands {
  saveReflectionLetter: (
    input: SaveReflectionLetterInput,
    nowIso?: string,
  ) => Promise<SaveReflectionLetterResult>;
  getReflectionLetterByWeek: (
    weekStart: string,
  ) => Promise<ReflectionLetter | undefined>;
  listActiveReflectionLetters: () => Promise<ReflectionLetter[]>;
  updateReflectionLetterAction: (
    letterId: string,
    patch: Partial<Pick<
      ReflectionLetterAction,
      'status' | 'confirmedTaskId' | 'rewrittenTitle' | 'actionExecutionId'
    >>,
    nowIso?: string,
    expected?: UpdateReflectionLetterActionExpected,
  ) => Promise<UpdateReflectionLetterActionResult>;
  softDeleteReflectionLetter: (
    letterId: string,
    nowIso?: string,
  ) => Promise<{ changed: boolean; letter?: ReflectionLetter }>;
}

interface ReflectionLetterCommandDeps {
  repository?: ReflectionLetterRepository;
  createId?: () => string;
}

const isActiveLetter = (letter: ReflectionLetter): boolean => !letter.deletedAt;

const isSameWeek = (
  letter: Pick<ReflectionLetter, 'weekStart'>,
  weekStart: string,
) => letter.weekStart === weekStart;

export const createReflectionLetterCommands = (
  deps: ReflectionLetterCommandDeps = {},
): ReflectionLetterCommands => {
  const repository = deps.repository ?? reflectionLetterRepository;
  const createId = deps.createId ?? uuidv4;

  return {
    saveReflectionLetter: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('reflectionLetters', async () => {
        if (
          !isValidCalendarDate(input.weekStart)
          || !isValidCalendarDate(input.weekEnd)
          || input.weekStart > input.weekEnd
        ) {
          throw new Error('回顾信日期范围无效，起始日期与结束日期必须为有效日期且起始日不晚于结束日');
        }
        const canGuardGen = !deps.repository;
        for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
          if (canGuardGen) {
            invalidateRawDbSnapshot();
          }
          const expectedGen = canGuardGen ? await readCollectionGeneration('reflectionLetters') : undefined;
          const letters = await repository.readAll();
          const targetLetter = letters.find(
            (letter) => isActiveLetter(letter) && isSameWeek(letter, input.weekStart),
          );
          const hasLinkedTask = Boolean(
            targetLetter && (
              targetLetter.suggestedAction.confirmedTaskId
              || targetLetter.suggestedAction.status === 'confirmed'
              || targetLetter.suggestedAction.status === 'rewritten'
            ),
          );
          const carriedPreviousConfirmedTaskId = hasLinkedTask
            ? targetLetter?.suggestedAction.confirmedTaskId
            : targetLetter?.suggestedAction.previousConfirmedTaskId;
          const previousTaskNotice = '本周前一版复盘已写入过任务，确认新行动前可在任务管理中核对';
          const baseNote = input.suggestedAction.note;
          const shouldAttachPreviousTaskNotice = hasLinkedTask || Boolean(carriedPreviousConfirmedTaskId);
          const nextNote = shouldAttachPreviousTaskNotice
            ? (baseNote?.trim()
              ? (baseNote.includes(previousTaskNotice) ? baseNote : `${baseNote.trim()}\n${previousTaskNotice}`)
              : previousTaskNotice)
            : baseNote;

          const nextId = hasLinkedTask && targetLetter
            ? (input.id && input.id !== targetLetter.id ? input.id : createId())
            : (targetLetter?.id ?? input.id ?? createId());

          const nextLetter: ReflectionLetter = {
            id: nextId,
            weekStart: input.weekStart,
            weekEnd: input.weekEnd,
            generatedAt: input.generatedAt,
            providerModel: input.providerModel,
            observations: input.observations,
            suggestedAction: {
              title: input.suggestedAction.title,
              note: nextNote,
              status: 'suggested',
              ...(carriedPreviousConfirmedTaskId
                ? { previousConfirmedTaskId: carriedPreviousConfirmedTaskId }
                : {}),
            },
            lastWeekReview: input.lastWeekReview,
            encouragement: input.encouragement,
            privacyLevel: 'S1-local',
            derivedFrom: input.derivedFrom,
            ...(input.aiOperationDigest ? { aiOperationDigest: input.aiOperationDigest } : {}),
            createdAt: hasLinkedTask ? nowIso : (targetLetter?.createdAt ?? nowIso),
            updatedAt: nowIso,
            deletedAt: null,
          };

          const nextLetters = hasLinkedTask && targetLetter
            ? [
              ...letters.map((letter) =>
                letter.id === targetLetter.id
                  ? {
                    ...letter,
                    updatedAt: nowIso,
                    deletedAt: nowIso,
                  }
                  : letter,
              ),
              nextLetter,
            ]
            : targetLetter
              ? letters.map((letter) => (letter.id === nextLetter.id ? nextLetter : letter))
              : [...letters, nextLetter];

          try {
            await (expectedGen !== undefined
              ? repository.writeAll(nextLetters, { expectedGeneration: expectedGen, conflictMode: 'reject' })
              : repository.writeAll(nextLetters));
            return {
              letter: nextLetter,
              letters: nextLetters,
              created: !targetLetter || hasLinkedTask,
            };
          } catch (error) {
            if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('保存回顾信冲突次数过多，请重试');
      }),
    getReflectionLetterByWeek: async (weekStart) => {
      if (!deps.repository) {
        invalidateRawDbSnapshot();
      }
      const letters = await repository.readAll();
      return letters.find((letter) => isActiveLetter(letter) && isSameWeek(letter, weekStart));
    },
    listActiveReflectionLetters: async () => {
      if (!deps.repository) {
        invalidateRawDbSnapshot();
      }
      const letters = await repository.readAll();
      return letters
        .filter(isActiveLetter)
        .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
    },
    updateReflectionLetterAction: (
      letterId,
      patch,
      nowIso = new Date().toISOString(),
      expected,
    ) =>
      enqueueCollectionOp('reflectionLetters', async () => {
        const canGuardGen = !deps.repository;
        for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
          if (canGuardGen) {
            invalidateRawDbSnapshot();
          }
          const expectedGen = canGuardGen ? await readCollectionGeneration('reflectionLetters') : undefined;
          const letters = await repository.readAll();
          const existingLetter = letters.find((letter) => letter.id === letterId && !letter.deletedAt);
          if (!existingLetter) {
            return { changed: false, reason: 'not_found' as const };
          }
          if (expected) {
            const mismatch =
              (expected.generatedAt !== undefined && existingLetter.generatedAt !== expected.generatedAt)
              || (expected.updatedAt !== undefined && existingLetter.updatedAt !== expected.updatedAt)
              || (expected.status !== undefined && existingLetter.suggestedAction.status !== expected.status)
              || ('confirmedTaskId' in expected
                && existingLetter.suggestedAction.confirmedTaskId !== expected.confirmedTaskId)
              || ('actionExecutionId' in expected
                && existingLetter.suggestedAction.actionExecutionId !== expected.actionExecutionId);
            if (mismatch) {
              return { changed: false, letter: existingLetter, reason: 'stale' as const };
            }
          }

          let updatedLetter: ReflectionLetter | undefined;
          const nextLetters = letters.map((letter) => {
            if (letter.id !== letterId || letter.deletedAt) {
              return letter;
            }

            updatedLetter = {
              ...letter,
              suggestedAction: { ...letter.suggestedAction, ...patch },
              updatedAt: nowIso,
            };
            return updatedLetter;
          });

          if (!updatedLetter) {
            return { changed: false, letter: undefined };
          }
          try {
            await (expectedGen !== undefined
              ? repository.writeAll(nextLetters, { expectedGeneration: expectedGen, conflictMode: 'reject' })
              : repository.writeAll(nextLetters));
            return { changed: true, letter: updatedLetter };
          } catch (error) {
            if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('更新回顾信冲突次数过多，请重试');
      }),
    softDeleteReflectionLetter: (letterId, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('reflectionLetters', async () => {
        const canGuardGen = !deps.repository;
        for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
          if (canGuardGen) {
            invalidateRawDbSnapshot();
          }
          const expectedGen = canGuardGen ? await readCollectionGeneration('reflectionLetters') : undefined;
          const letters = await repository.readAll();
          let changed = false;
          let deletedLetter: ReflectionLetter | undefined;

          const nextLetters = letters.map((letter) => {
            if (letter.id !== letterId || letter.deletedAt) {
              return letter;
            }

            deletedLetter = letter.deletedAt
              ? letter
              : { ...letter, updatedAt: nowIso, deletedAt: nowIso };
            changed = !letter.deletedAt;
            return deletedLetter;
          });

          if (!changed) {
            return { changed: false, letter: deletedLetter };
          }
          try {
            await (expectedGen !== undefined
              ? repository.writeAll(nextLetters, { expectedGeneration: expectedGen, conflictMode: 'reject' })
              : repository.writeAll(nextLetters));
            return { changed: true, letter: deletedLetter };
          } catch (error) {
            if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('删除回顾信冲突次数过多，请重试');
      }),
  };
};

const defaultReflectionLetterCommands = createReflectionLetterCommands();

export const saveReflectionLetter = defaultReflectionLetterCommands.saveReflectionLetter;
export const getReflectionLetterByWeek = defaultReflectionLetterCommands.getReflectionLetterByWeek;
export const listActiveReflectionLetters =
  defaultReflectionLetterCommands.listActiveReflectionLetters;
export const updateReflectionLetterAction =
  defaultReflectionLetterCommands.updateReflectionLetterAction;
export const softDeleteReflectionLetter =
  defaultReflectionLetterCommands.softDeleteReflectionLetter;

import { v4 as uuidv4 } from 'uuid';
import type { Countdown } from '../types';
import {
  countdownRepository,
  type CountdownRepository,
} from '../repositories/countdownRepository';
import {
  isCountdownAllDay,
  normalizeAllDayTargetDate,
  parseCountdownTarget,
} from '../services/countdownMetrics';
import { isDBGenerationConflictError } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { readCollectionGeneration } from '../repositories/appRepository';
import { enqueueCollectionOp } from '../utils/commandQueue';
import { isActiveSyncEntity } from '../utils/syncFilters';

export type CountdownSaveInput = Omit<Countdown, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

export interface SaveCountdownOptions {
  rejectIfDeleted?: boolean;
}

export interface SaveCountdownResult {
  countdown: Countdown;
  countdowns: Countdown[];
  created: boolean;
}

export interface DeleteCountdownResult {
  changed: boolean;
  countdown?: Countdown;
  countdowns: Countdown[];
}

export interface CountdownCommands {
  saveCountdown: (
    input: CountdownSaveInput,
    nowIso?: string,
    options?: SaveCountdownOptions,
  ) => Promise<SaveCountdownResult>;
  createCountdown: (
    input: Omit<CountdownSaveInput, 'id' | 'createdAt'>,
    nowIso?: string,
  ) => Promise<SaveCountdownResult>;
  deleteCountdown: (countdownId: string, nowIso?: string) => Promise<DeleteCountdownResult>;
}

export const createCountdownCommands = (
  deps: { countdownRepo?: CountdownRepository } = {},
): CountdownCommands => {
  const repository = deps.countdownRepo ?? countdownRepository;
  const readRawCountdowns = async (): Promise<Countdown[]> => (
    repository.readAllRaw ? repository.readAllRaw() : repository.readAll()
  );

  const saveCountdown: CountdownCommands['saveCountdown'] = (
    input,
    nowIso = new Date().toISOString(),
    options,
  ) => enqueueCollectionOp('countdowns', async () => {
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle) {
      throw new Error('倒数日标题不能为空');
    }
    const trimmedCategory = input.category?.trim();
    if (!trimmedCategory) {
      throw new Error('倒数日分类不能为空');
    }
    if (!parseCountdownTarget(input.targetDate).isValid()) {
      throw new Error('倒数日目标日期无效');
    }
    const canGuardGen = !deps.countdownRepo;
    for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
      if (canGuardGen) {
        invalidateRawDbSnapshot();
      }
      const expectedGen = canGuardGen ? await readCollectionGeneration('countdowns') : undefined;
      const allCountdowns = await readRawCountdowns();
      const existingCountdown = input.id
        ? allCountdowns.find((countdown) => countdown.id === input.id)
        : undefined;
      if (options?.rejectIfDeleted && (!existingCountdown || existingCountdown.deletedAt)) {
        throw new Error('该倒数日已被删除');
      }
      const resolvedIsAllDay = isCountdownAllDay(input.targetDate, input.isAllDay);
      const normalizedTargetDate = resolvedIsAllDay
        ? normalizeAllDayTargetDate(input.targetDate)
        : input.targetDate;
      const resolvedRepeatYearly = input.repeatYearly !== undefined
        ? Boolean(input.repeatYearly)
        : Boolean(existingCountdown?.repeatYearly);

      const normalizedInput: CountdownSaveInput = {
        ...input,
        targetDate: normalizedTargetDate,
        isAllDay: resolvedIsAllDay,
        ...(resolvedRepeatYearly ? { repeatYearly: true } : { repeatYearly: undefined }),
        title: trimmedTitle,
        category: trimmedCategory,
        // 决策 P-2：一句话备忘为本地可选字段，空串统一归一为缺省，避免落库残留空值。
        motto: input.motto?.trim() || undefined,
      };
      const nextDeletedAt = normalizedInput.deletedAt !== undefined
        ? normalizedInput.deletedAt
        : null;
      const normalizedCountdown: Countdown = {
        ...(existingCountdown ?? {}),
        ...normalizedInput,
        id: existingCountdown?.id ?? normalizedInput.id ?? uuidv4(),
        createdAt: existingCountdown?.createdAt ?? normalizedInput.createdAt ?? nowIso,
        updatedAt: nowIso,
        deletedAt: nextDeletedAt,
      };
      const nextAllCountdowns = existingCountdown
        ? allCountdowns.map((countdown) => (
          countdown.id === normalizedCountdown.id ? normalizedCountdown : countdown
        ))
        : [...allCountdowns, normalizedCountdown];

      try {
        await (expectedGen !== undefined
          ? repository.writeAll(nextAllCountdowns, { expectedGeneration: expectedGen, conflictMode: 'reject' })
          : repository.writeAll(nextAllCountdowns));
        return {
          countdown: normalizedCountdown,
          countdowns: nextAllCountdowns.filter(isActiveSyncEntity),
          created: !existingCountdown,
        };
      } catch (error) {
        if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('保存倒数日冲突次数过多，请重试');
  });

  return {
    saveCountdown,
    createCountdown: (input, nowIso) => saveCountdown(input, nowIso),
    deleteCountdown: (countdownId, nowIso = new Date().toISOString()) => enqueueCollectionOp('countdowns', async () => {
      const canGuardGen = !deps.countdownRepo;
      for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
        if (canGuardGen) {
          invalidateRawDbSnapshot();
        }
        const expectedGen = canGuardGen ? await readCollectionGeneration('countdowns') : undefined;
        const allCountdowns = await readRawCountdowns();
        const target = allCountdowns.find(
          (item) => item.id === countdownId && isActiveSyncEntity(item),
        );
        if (!target) {
          return {
            changed: false,
            countdowns: allCountdowns.filter(isActiveSyncEntity),
          };
        }

        const deletedCountdown: Countdown = {
          ...target,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
        const nextAllCountdowns = allCountdowns.map((item) => (
          item.id === countdownId ? deletedCountdown : item
        ));
        try {
          await (expectedGen !== undefined
            ? repository.writeAll(nextAllCountdowns, { expectedGeneration: expectedGen, conflictMode: 'reject' })
            : repository.writeAll(nextAllCountdowns));
          return {
            changed: true,
            countdown: deletedCountdown,
            countdowns: nextAllCountdowns.filter(isActiveSyncEntity),
          };
        } catch (error) {
          if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('删除倒数日冲突次数过多，请重试');
    }),
  };
};

const defaultCountdownCommands = createCountdownCommands();

export const saveCountdown = defaultCountdownCommands.saveCountdown;
export const createCountdown = defaultCountdownCommands.createCountdown;
export const deleteCountdown = defaultCountdownCommands.deleteCountdown;

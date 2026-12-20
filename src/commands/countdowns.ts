import { v4 as uuidv4 } from 'uuid';
import type { Countdown } from '../types';
import {
  countdownRepository,
  type CountdownRepository,
} from '../repositories/countdownRepository';
import { parseCountdownTarget } from '../services/countdownMetrics';
import { enqueueCollectionOp } from '../utils/commandQueue';

export type CountdownSaveInput = Omit<Countdown, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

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
  saveCountdown: (input: CountdownSaveInput, nowIso?: string) => Promise<SaveCountdownResult>;
  createCountdown: (
    input: Omit<CountdownSaveInput, 'id' | 'createdAt'>,
    nowIso?: string,
  ) => Promise<SaveCountdownResult>;
  deleteCountdown: (countdownId: string) => Promise<DeleteCountdownResult>;
}

export const createCountdownCommands = (
  deps: { countdownRepo?: CountdownRepository } = {},
): CountdownCommands => {
  const repository = deps.countdownRepo ?? countdownRepository;

  const saveCountdown: CountdownCommands['saveCountdown'] = (
    input,
    nowIso = new Date().toISOString(),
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
    const countdowns = await repository.readAll();
    const existingCountdown = input.id
      ? countdowns.find((countdown) => countdown.id === input.id)
      : undefined;
    const normalizedInput: CountdownSaveInput = {
      ...input,
      title: trimmedTitle,
      category: trimmedCategory,
      // 决策 P-2：一句话备忘为本地可选字段，空串统一归一为缺省，避免落库残留空值。
      motto: input.motto?.trim() || undefined,
    };
    const normalizedCountdown: Countdown = {
      ...(existingCountdown ?? {}),
      ...normalizedInput,
      id: existingCountdown?.id ?? normalizedInput.id ?? uuidv4(),
      createdAt: existingCountdown?.createdAt ?? normalizedInput.createdAt ?? nowIso,
    };
    const nextCountdowns = existingCountdown
      ? countdowns.map((countdown) => (
        countdown.id === normalizedCountdown.id ? normalizedCountdown : countdown
      ))
      : [...countdowns, normalizedCountdown];

    await repository.writeAll(nextCountdowns);

    return {
      countdown: normalizedCountdown,
      countdowns: nextCountdowns,
      created: !existingCountdown,
    };
  });

  return {
    saveCountdown,
    createCountdown: (input, nowIso) => saveCountdown(input, nowIso),
    deleteCountdown: (countdownId) => enqueueCollectionOp('countdowns', async () => {
      const countdowns = await repository.readAll();
      const countdown = countdowns.find((item) => item.id === countdownId);
      if (!countdown) {
        return { changed: false, countdowns };
      }

      const nextCountdowns = countdowns.filter((item) => item.id !== countdownId);
      await repository.writeAll(nextCountdowns);

      return {
        changed: true,
        countdown,
        countdowns: nextCountdowns,
      };
    }),
  };
};

const defaultCountdownCommands = createCountdownCommands();

export const saveCountdown = defaultCountdownCommands.saveCountdown;
export const createCountdown = defaultCountdownCommands.createCountdown;
export const deleteCountdown = defaultCountdownCommands.deleteCountdown;

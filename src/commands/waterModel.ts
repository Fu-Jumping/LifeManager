import type { DailyWater, WaterIntake } from '../types';
import { formatLocalClockTime, isValidCalendarDate, parseHourMinute } from '../utils/logicalDate';
import { isSoftDeleted } from '../utils/syncFilters';

const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const normalizeTime = (value: string | undefined): string => {
  if (!isNonEmptyString(value)) {
    return '00:00';
  }

  const parsed = parseHourMinute(value, { allow24: false });
  if (!parsed) {
    return '00:00';
  }

  return `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
};

export const MIN_WATER_GOAL_ML = 500;
export const MAX_WATER_GOAL_ML = 5000;
export const DEFAULT_WATER_GOAL_ML = 2000;
export const MAX_WATER_AMOUNT_ML = 20_000;

export class WaterDailyLimitExceededError extends Error {
  readonly code = 'WATER_DAILY_LIMIT_EXCEEDED';

  constructor(limitMl: number = MAX_WATER_AMOUNT_ML) {
    super(`单日饮水量不能超过 ${limitMl} mL`);
    this.name = 'WaterDailyLimitExceededError';
  }
}

export const normalizeWaterAmount = (value: unknown, fallback = 0): number => {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 0
      ? Math.min(MAX_WATER_AMOUNT_ML, Math.round(fallback))
      : 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return safeFallback;
  }
  return Math.min(MAX_WATER_AMOUNT_ML, Math.round(value));
};

export const normalizeWaterGoal = (
  value: unknown,
  fallback = DEFAULT_WATER_GOAL_ML,
): number => {
  const roundedFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
      ? Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, Math.round(fallback)))
      : DEFAULT_WATER_GOAL_ML;

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return roundedFallback;
  }
  return Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, Math.round(value)));
};

export const clampWaterGoal = (
  value: unknown,
  fallback = DEFAULT_WATER_GOAL_ML,
): number => {
  const safeFallback = normalizeWaterGoal(fallback, DEFAULT_WATER_GOAL_ML);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return safeFallback;
  }
  return Math.min(MAX_WATER_GOAL_ML, Math.max(MIN_WATER_GOAL_ML, Math.round(value)));
};

export const resolvePositiveWaterGoal = (
  value: unknown,
  fallback = DEFAULT_WATER_GOAL_ML,
): number => {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
      ? clampWaterGoal(fallback, DEFAULT_WATER_GOAL_ML)
      : DEFAULT_WATER_GOAL_ML;

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return safeFallback;
  }
  return clampWaterGoal(value, safeFallback);
};

const toDayStartIso = (date: string | undefined): string => {
  if (!isNonEmptyString(date) || !isValidCalendarDate(date.trim())) {
    return EPOCH_ISO;
  }
  const [year, month, day] = date.trim().split('-').map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0).toISOString();
};

const toDateTimeIso = (
  date: string | undefined,
  time: string | undefined,
  fallback: string,
): string => {
  if (!isNonEmptyString(date) || !isValidCalendarDate(date.trim())) {
    return fallback;
  }

  const parsedTime = parseHourMinute(normalizeTime(time), { allow24: false });
  const [year, month, day] = date.trim().split('-').map(Number);
  return new Date(year, month - 1, day, parsedTime?.hour ?? 0, parsedTime?.minute ?? 0, 0, 0).toISOString();
};

const parseTimestampMs = (value: string | null | undefined): number => {
  if (!isNonEmptyString(value)) {
    return -Infinity;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : -Infinity;
};

const maxIso = (...values: Array<string | null | undefined>): string => {
  let bestValue: string | null = null;
  let bestMs = -Infinity;
  for (const value of values) {
    const ms = parseTimestampMs(value);
    if (ms === -Infinity) {
      continue;
    }
    if (bestValue === null || ms > bestMs) {
      bestValue = value!;
      bestMs = ms;
    }
  }
  return bestValue ?? EPOCH_ISO;
};

const minIso = (...values: Array<string | null | undefined>): string => {
  let bestValue: string | null = null;
  let bestMs = Infinity;
  for (const value of values) {
    const ms = parseTimestampMs(value);
    if (ms === -Infinity) {
      continue;
    }
    if (bestValue === null || ms < bestMs) {
      bestValue = value!;
      bestMs = ms;
    }
  }
  return bestValue ?? EPOCH_ISO;
};

export const createWaterRecordId = (date: string): string => `water:${date}`;

export const createLegacyWaterIntakeId = ({
  date,
  index,
  time,
  amount,
}: {
  date: string;
  index: number;
  time?: string;
  amount: number;
}): string =>
  `water:${date}:intake:${index}:${normalizeTime(time)}:${Math.round(amount)}`;

let runtimeWaterIntakeSeq = 0;

const createRuntimeWaterIntakeId = (date: string, nowIso: string): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `water:${date}:intake:${globalThis.crypto.randomUUID()}`;
  }

  runtimeWaterIntakeSeq += 1;
  const randomSuffix = Math.random().toString(36).slice(2, 8);
  return `water:${date}:intake:${nowIso.replace(/[^0-9]/g, '')}-${runtimeWaterIntakeSeq}-${randomSuffix}`;
};

const normalizeWaterIntake = (
  intake: Partial<WaterIntake> & { amount?: number; time?: string },
  context: {
    date: string;
    index: number;
    recordCreatedAt: string;
  },
): WaterIntake => {
  const createdAt =
    intake.createdAt ??
    intake.updatedAt ??
    toDateTimeIso(context.date, intake.time, context.recordCreatedAt);
  const updatedAt = intake.updatedAt ?? createdAt;

  return {
    intakeId:
      intake.intakeId ??
      createLegacyWaterIntakeId({
        date: context.date,
        index: context.index,
        time: intake.time,
        amount: normalizeWaterAmount(intake.amount, 0),
      }),
    time: normalizeTime(intake.time),
    amount: normalizeWaterAmount(intake.amount, 0),
    createdAt,
    updatedAt,
    deletedAt: intake.deletedAt ?? null,
  };
};

const sortIntakes = (intakes: WaterIntake[]): WaterIntake[] =>
  [...intakes].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) ||
      left.intakeId.localeCompare(right.intakeId),
  );

const sumActiveIntakes = (intakes: WaterIntake[]): number =>
  Math.min(
    MAX_WATER_AMOUNT_ML,
    Math.round(
      intakes
        .filter((intake) => !isSoftDeleted(intake.deletedAt))
        .reduce((total, intake) => total + normalizeWaterAmount(intake.amount, 0), 0),
    ),
  );

const resolveRecordDeletedAt = (
  left: DailyWater,
  right: DailyWater,
): string | null => {
  const leftDeleteWins =
    isSoftDeleted(left.deletedAt)
    && parseTimestampMs(left.deletedAt) >= parseTimestampMs(right.updatedAt);
  const rightDeleteWins =
    isSoftDeleted(right.deletedAt)
    && parseTimestampMs(right.deletedAt) >= parseTimestampMs(left.updatedAt);
  const candidates = [
    leftDeleteWins ? left.deletedAt : null,
    rightDeleteWins ? right.deletedAt : null,
  ].filter((value): value is string => isNonEmptyString(value));

  return candidates.length > 0 ? maxIso(...candidates) : null;
};

const mergeWaterIntake = (left: WaterIntake, right: WaterIntake): WaterIntake => {
  const leftDeleteWins =
    isSoftDeleted(left.deletedAt)
    && parseTimestampMs(left.deletedAt) >= parseTimestampMs(right.updatedAt);
  const rightDeleteWins =
    isSoftDeleted(right.deletedAt)
    && parseTimestampMs(right.deletedAt) >= parseTimestampMs(left.updatedAt);

  if (leftDeleteWins && !rightDeleteWins) {
    return {
      ...left,
      updatedAt: maxIso(left.updatedAt, right.updatedAt, left.deletedAt),
    };
  }

  if (rightDeleteWins && !leftDeleteWins) {
    return {
      ...right,
      updatedAt: maxIso(left.updatedAt, right.updatedAt, right.deletedAt),
    };
  }

  const winning =
    parseTimestampMs(right.updatedAt) >= parseTimestampMs(left.updatedAt) ? right : left;
  const deletedAtCandidates = [
    leftDeleteWins ? left.deletedAt : null,
    rightDeleteWins ? right.deletedAt : null,
  ].filter((value): value is string => isNonEmptyString(value));
  return {
    ...winning,
    createdAt: minIso(left.createdAt, right.createdAt),
    updatedAt: maxIso(left.updatedAt, right.updatedAt, left.deletedAt, right.deletedAt),
    deletedAt:
      deletedAtCandidates.length > 0 ? maxIso(...deletedAtCandidates) : null,
  };
};

export const normalizeDailyWaterRecord = (
  record: Partial<DailyWater> & {
    date: string;
    goal?: number;
    amount?: number;
    intakes?: Array<Partial<WaterIntake> & { amount?: number; time?: string }>;
  },
  defaultGoal = DEFAULT_WATER_GOAL_ML,
): DailyWater => {
  const date = isNonEmptyString(record.date) ? record.date.trim() : '1970-01-01';
  const createdAt =
    record.createdAt ?? record.updatedAt ?? toDayStartIso(date);
  const legacyAmount = normalizeWaterAmount(record.amount, 0);
  const sourceIntakes =
    Array.isArray(record.intakes) && record.intakes.length > 0
      ? record.intakes
      : legacyAmount > 0
        ? [
            {
              time: '00:00',
              amount: legacyAmount,
            },
          ]
        : [];
  const intakes = sortIntakes(
    sourceIntakes.map((intake, index) =>
      normalizeWaterIntake(intake, {
        date,
        index,
        recordCreatedAt: createdAt,
      }),
    ),
  );
  const goal = normalizeWaterGoal(record.goal, defaultGoal);
  const goalUpdatedAt =
    record.goalUpdatedAt ?? record.updatedAt ?? record.createdAt ?? createdAt;
  const deletedAt = record.deletedAt ?? null;
  const updatedAt = maxIso(
    record.updatedAt,
    createdAt,
    goalUpdatedAt,
    deletedAt,
    ...intakes.map((intake) => intake.updatedAt),
    ...intakes.map((intake) => intake.deletedAt),
  );

  return {
    id: isNonEmptyString(record.id) ? record.id : createWaterRecordId(date),
    date,
    amount: sumActiveIntakes(intakes),
    goal,
    goalUpdatedAt,
    intakes,
    createdAt,
    updatedAt,
    deletedAt,
  };
};

export const mergeWaterRecords = (
  left: Partial<DailyWater> | null | undefined,
  right: Partial<DailyWater> | null | undefined,
  defaultGoal = 2000,
): DailyWater => {
  if (!left && !right) {
    return normalizeDailyWaterRecord(
      {
        date: '1970-01-01',
        goal: defaultGoal,
        intakes: [],
      },
      defaultGoal,
    );
  }

  if (!left) {
    return normalizeDailyWaterRecord(
      right as Partial<DailyWater> & { date: string },
      defaultGoal,
    );
  }

  if (!right) {
    return normalizeDailyWaterRecord(
      left as Partial<DailyWater> & { date: string },
      defaultGoal,
    );
  }

  const normalizedLeft = normalizeDailyWaterRecord(
    left as Partial<DailyWater> & { date: string },
    defaultGoal,
  );
  const normalizedRight = normalizeDailyWaterRecord(
    right as Partial<DailyWater> & { date: string },
    defaultGoal,
  );

  const intakeMap = new Map<string, WaterIntake>();
  for (const intake of normalizedLeft.intakes) {
    intakeMap.set(intake.intakeId, intake);
  }
  for (const intake of normalizedRight.intakes) {
    const current = intakeMap.get(intake.intakeId);
    intakeMap.set(
      intake.intakeId,
      current ? mergeWaterIntake(current, intake) : intake,
    );
  }

  const goalSource =
    parseTimestampMs(normalizedRight.goalUpdatedAt) >= parseTimestampMs(normalizedLeft.goalUpdatedAt)
      ? normalizedRight
      : normalizedLeft;
  const merged = normalizeDailyWaterRecord(
    {
      id: normalizedLeft.id,
      date: normalizedLeft.date,
      goal: goalSource.goal,
      goalUpdatedAt: goalSource.goalUpdatedAt,
      intakes: sortIntakes([...intakeMap.values()]),
      createdAt: minIso(normalizedLeft.createdAt, normalizedRight.createdAt),
      updatedAt: maxIso(
        normalizedLeft.updatedAt,
        normalizedRight.updatedAt,
        goalSource.goalUpdatedAt,
      ),
      deletedAt: resolveRecordDeletedAt(normalizedLeft, normalizedRight),
    },
    defaultGoal,
  );

  return merged;
};

const replaceWaterRecord = (
  records: DailyWater[],
  nextRecord: DailyWater,
): DailyWater[] => {
  const others = records.filter((record) => record.date !== nextRecord.date);
  return [...others, nextRecord].sort((left, right) => left.date.localeCompare(right.date));
};

const resolveBaseWaterRecord = (
  records: DailyWater[],
  date: string,
  defaultGoal: number,
  nowIso: string,
  options?: { clearSoftDeletedIntakes?: boolean },
): { base: DailyWater; wasSoftDeleted: boolean } => {
  const matching = records.filter((record) => record.date === date);
  if (matching.length === 0) {
    return {
      base: normalizeDailyWaterRecord(
        {
          date,
          goal: defaultGoal,
          goalUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          intakes: [],
        },
        defaultGoal,
      ),
      wasSoftDeleted: false,
    };
  }

  let merged = normalizeDailyWaterRecord(matching[0]!, defaultGoal);
  for (let i = 1; i < matching.length; i += 1) {
    merged = mergeWaterRecords(merged, matching[i]!, defaultGoal);
  }

  const wasSoftDeleted = isSoftDeleted(merged.deletedAt);
  if (!wasSoftDeleted || !options?.clearSoftDeletedIntakes) {
    return { base: merged, wasSoftDeleted };
  }

  const tombstoneAt = merged.deletedAt ?? nowIso;
  const tombstonedIntakes = merged.intakes.map((intake) => (
    isSoftDeleted(intake.deletedAt)
      ? intake
      : {
          ...intake,
          updatedAt: maxIso(intake.updatedAt, tombstoneAt),
          deletedAt: tombstoneAt,
        }
  ));
  return {
    base: normalizeDailyWaterRecord(
      {
        ...merged,
        intakes: tombstonedIntakes,
      },
      defaultGoal,
    ),
    wasSoftDeleted: true,
  };
};

export const addWaterIntakeToRecords = (
  records: DailyWater[],
  input: { date: string; amount: number; time?: string; intakeId?: string },
  options?: { defaultGoal?: number; nowIso?: string },
): { records: DailyWater[]; record: DailyWater; intake: WaterIntake } => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? 2000;
  const { base } = resolveBaseWaterRecord(records, input.date, defaultGoal, nowIso, {
    clearSoftDeletedIntakes: true,
  });
  const intake: WaterIntake = {
    intakeId: input.intakeId ?? createRuntimeWaterIntakeId(input.date, nowIso),
    time: normalizeTime(input.time ?? formatLocalClockTime(nowIso)),
    amount: normalizeWaterAmount(input.amount, 0),
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };
  if (base.amount + intake.amount > MAX_WATER_AMOUNT_ML) {
    throw new WaterDailyLimitExceededError(MAX_WATER_AMOUNT_ML);
  }
  const record = normalizeDailyWaterRecord(
    {
      ...base,
      deletedAt: null,
      updatedAt: nowIso,
      intakes: [...base.intakes, intake],
    },
    defaultGoal,
  );

  return {
    intake,
    record,
    records: replaceWaterRecord(records, record),
  };
};

export const setWaterGoalOnRecords = (
  records: DailyWater[],
  input: { date: string; goal: number },
  options?: { defaultGoal?: number; nowIso?: string },
): { records: DailyWater[]; record: DailyWater } => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? 2000;
  const safeGoal = normalizeWaterGoal(input.goal, defaultGoal);
  const { base } = resolveBaseWaterRecord(records, input.date, safeGoal, nowIso, {
    clearSoftDeletedIntakes: true,
  });
  const record = normalizeDailyWaterRecord(
    {
      ...base,
      goal: safeGoal,
      goalUpdatedAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    },
    defaultGoal,
  );

  return {
    record,
    records: replaceWaterRecord(records, record),
  };
};

export const softDeleteWaterIntakeFromRecords = (
  records: DailyWater[],
  input: { date: string; intakeId: string },
  options?: { defaultGoal?: number; nowIso?: string },
): {
  changed: boolean;
  records: DailyWater[];
  record: DailyWater;
  intake?: WaterIntake;
} => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? 2000;
  const { base } = resolveBaseWaterRecord(records, input.date, defaultGoal, nowIso);

  let changed = false;
  let deletedIntake: WaterIntake | undefined;

  const nextIntakes = base.intakes.map((intake) => {
    if (intake.intakeId !== input.intakeId) {
      return intake;
    }

    if (isSoftDeleted(intake.deletedAt)) {
      deletedIntake = intake;
      return intake;
    }

    changed = true;
    deletedIntake = {
      ...intake,
      updatedAt: nowIso,
      deletedAt: nowIso,
    };
    return deletedIntake;
  });

  const record = normalizeDailyWaterRecord(
    {
      ...base,
      updatedAt: changed ? nowIso : base.updatedAt,
      intakes: nextIntakes,
    },
    defaultGoal,
  );

  return {
    changed,
    record,
    records: changed ? replaceWaterRecord(records, record) : records,
    intake: deletedIntake,
  };
};

export const restoreWaterIntakeToRecords = (
  records: DailyWater[],
  input: { date: string; intake: WaterIntake },
  options?: { defaultGoal?: number; nowIso?: string },
): {
  changed: boolean;
  records: DailyWater[];
  record: DailyWater;
  intake?: WaterIntake;
} => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? 2000;
  const { base } = resolveBaseWaterRecord(records, input.date, defaultGoal, nowIso, {
    clearSoftDeletedIntakes: true,
  });

  let changed = false;
  let restoredIntake: WaterIntake | undefined;

  const nextIntakes = base.intakes.map((intake) => {
    if (intake.intakeId !== input.intake.intakeId) {
      return intake;
    }

    if (!isSoftDeleted(intake.deletedAt)) {
      restoredIntake = intake;
      return intake;
    }

    changed = true;
    restoredIntake = {
      ...input.intake,
      updatedAt: nowIso,
      deletedAt: null,
    };
    return restoredIntake;
  });

  if (!restoredIntake) {
    changed = true;
    restoredIntake = {
      ...input.intake,
      createdAt: input.intake.createdAt ?? nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    nextIntakes.push(restoredIntake);
  }

  if (changed && base.amount + normalizeWaterAmount(restoredIntake.amount, 0) > MAX_WATER_AMOUNT_ML) {
    throw new WaterDailyLimitExceededError(MAX_WATER_AMOUNT_ML);
  }

  const record = normalizeDailyWaterRecord(
    {
      ...base,
      deletedAt: null,
      updatedAt: changed ? nowIso : base.updatedAt,
      intakes: nextIntakes,
    },
    defaultGoal,
  );

  return {
    changed,
    record,
    records: changed ? replaceWaterRecord(records, record) : records,
    intake: restoredIntake,
  };
};

export interface SetDailyWaterAmountInput {
  date: string;
  targetAmount: number;
  time?: string;
  intakeId?: string;
}

export interface SetDailyWaterAmountResult {
  changed: boolean;
  records: DailyWater[];
  record: DailyWater;
  deletedIntakes: WaterIntake[];
  addedIntake?: WaterIntake;
}

export const buildSetDailyWaterAmountRecords = (
  records: DailyWater[],
  input: SetDailyWaterAmountInput,
  options?: { defaultGoal?: number; nowIso?: string },
): SetDailyWaterAmountResult => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? DEFAULT_WATER_GOAL_ML;
  const targetAmount = normalizeWaterAmount(input.targetAmount, 0);
  const { base } = resolveBaseWaterRecord(records, input.date, defaultGoal, nowIso, {
    clearSoftDeletedIntakes: true,
  });

  const currentAmount = base.amount;
  if (currentAmount === targetAmount) {
    return {
      changed: false,
      records,
      record: base,
      deletedIntakes: [],
    };
  }

  const clockTime = normalizeTime(input.time ?? formatLocalClockTime(nowIso));

  if (currentAmount < targetAmount) {
    const addedIntake: WaterIntake = {
      intakeId: input.intakeId ?? createRuntimeWaterIntakeId(input.date, nowIso),
      time: clockTime,
      amount: targetAmount - currentAmount,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    const record = normalizeDailyWaterRecord(
      {
        ...base,
        deletedAt: null,
        updatedAt: nowIso,
        intakes: [...base.intakes, addedIntake],
      },
      defaultGoal,
    );
    return {
      changed: true,
      records: replaceWaterRecord(records, record),
      record,
      deletedIntakes: [],
      addedIntake,
    };
  }

  const activeDeletionOrder = base.intakes
    .filter((intake) => !isSoftDeleted(intake.deletedAt))
    .sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt)
        || right.intakeId.localeCompare(left.intakeId),
    );

  const idsToDelete = new Set<string>();
  let remainingAmount = currentAmount;
  for (const intake of activeDeletionOrder) {
    if (remainingAmount <= targetAmount) {
      break;
    }
    idsToDelete.add(intake.intakeId);
    remainingAmount -= intake.amount;
  }

  const deletedIntakes: WaterIntake[] = [];
  const nextIntakes = base.intakes.map((intake) => {
    if (!idsToDelete.has(intake.intakeId)) {
      return intake;
    }
    const deleted: WaterIntake = {
      ...intake,
      updatedAt: nowIso,
      deletedAt: nowIso,
    };
    deletedIntakes.push(deleted);
    return deleted;
  });

  let addedIntake: WaterIntake | undefined;
  if (remainingAmount < targetAmount) {
    addedIntake = {
      intakeId: input.intakeId ?? createRuntimeWaterIntakeId(input.date, nowIso),
      time: clockTime,
      amount: targetAmount - remainingAmount,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    nextIntakes.push(addedIntake);
  }

  const record = normalizeDailyWaterRecord(
    {
      ...base,
      deletedAt: null,
      updatedAt: nowIso,
      intakes: nextIntakes,
    },
    defaultGoal,
  );

  return {
    changed: true,
    records: replaceWaterRecord(records, record),
    record,
    deletedIntakes,
    addedIntake,
  };
};

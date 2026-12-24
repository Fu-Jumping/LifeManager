import type { DailyWater, WaterIntake } from '../types';
import { formatLocalClockTime, isValidCalendarDate, parseHourMinute } from '../utils/logicalDate';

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

const MIN_WATER_GOAL = 100;
const MAX_WATER_GOAL = 20000;
const FALLBACK_WATER_GOAL = 2000;

const normalizeNumber = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const normalizeWaterGoal = (value: unknown, fallback = FALLBACK_WATER_GOAL): number => {
  const safeFallback =
    typeof fallback === 'number'
    && Number.isFinite(fallback)
    && fallback >= MIN_WATER_GOAL
    && fallback <= MAX_WATER_GOAL
      ? fallback
      : FALLBACK_WATER_GOAL;

  return typeof value === 'number'
    && Number.isFinite(value)
    && value >= MIN_WATER_GOAL
    && value <= MAX_WATER_GOAL
    ? value
    : safeFallback;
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

const maxIso = (...values: Array<string | null | undefined>): string =>
  values
    .filter((value): value is string => isNonEmptyString(value))
    .reduce((latest, current) => (current > latest ? current : latest), EPOCH_ISO);

const minIso = (...values: Array<string | null | undefined>): string =>
  values
    .filter((value): value is string => isNonEmptyString(value))
    .reduce((earliest, current) => (current < earliest ? current : earliest), maxIso(...values));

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

const createRuntimeWaterIntakeId = (date: string, nowIso: string): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `water:${date}:intake:${globalThis.crypto.randomUUID()}`;
  }

  return `water:${date}:intake:${nowIso.replace(/[^0-9]/g, '')}`;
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
        amount: normalizeNumber(intake.amount, 0),
      }),
    time: normalizeTime(intake.time),
    amount: normalizeNumber(intake.amount, 0),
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
  intakes
    .filter((intake) => !intake.deletedAt)
    .reduce((total, intake) => total + normalizeNumber(intake.amount, 0), 0);

const resolveRecordDeletedAt = (
  left: DailyWater,
  right: DailyWater,
): string | null => {
  const leftDeleteWins = left.deletedAt && left.deletedAt >= right.updatedAt;
  const rightDeleteWins = right.deletedAt && right.deletedAt >= left.updatedAt;
  const candidates = [
    leftDeleteWins ? left.deletedAt : null,
    rightDeleteWins ? right.deletedAt : null,
  ].filter((value): value is string => isNonEmptyString(value));

  return candidates.length > 0 ? maxIso(...candidates) : null;
};

const mergeWaterIntake = (left: WaterIntake, right: WaterIntake): WaterIntake => {
  const leftDeleteWins = left.deletedAt && left.deletedAt >= right.updatedAt;
  const rightDeleteWins = right.deletedAt && right.deletedAt >= left.updatedAt;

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

  const winning = right.updatedAt >= left.updatedAt ? right : left;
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
  defaultGoal = 2000,
): DailyWater => {
  const date = isNonEmptyString(record.date) ? record.date.trim() : '1970-01-01';
  const createdAt =
    record.createdAt ?? record.updatedAt ?? toDayStartIso(date);
  const sourceIntakes =
    Array.isArray(record.intakes) && record.intakes.length > 0
      ? record.intakes
      : normalizeNumber(record.amount, 0) > 0
        ? [
            {
              time: '00:00',
              amount: normalizeNumber(record.amount, 0),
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
    normalizedRight.goalUpdatedAt >= normalizedLeft.goalUpdatedAt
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

export const addWaterIntakeToRecords = (
  records: DailyWater[],
  input: { date: string; amount: number; time?: string; intakeId?: string },
  options?: { defaultGoal?: number; nowIso?: string },
): { records: DailyWater[]; record: DailyWater; intake: WaterIntake } => {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const defaultGoal = options?.defaultGoal ?? 2000;
  const existing = records.find((record) => record.date === input.date);
  const base = existing
    ? normalizeDailyWaterRecord(existing, defaultGoal)
    : normalizeDailyWaterRecord(
        {
          date: input.date,
          goal: defaultGoal,
          goalUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          intakes: [],
        },
        defaultGoal,
      );
  const intake: WaterIntake = {
    intakeId: input.intakeId ?? createRuntimeWaterIntakeId(input.date, nowIso),
    time: normalizeTime(input.time ?? formatLocalClockTime(nowIso)),
    amount: normalizeNumber(input.amount, 0),
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };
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
  const existing = records.find((record) => record.date === input.date);
  const base = existing
    ? normalizeDailyWaterRecord(existing, defaultGoal)
    : normalizeDailyWaterRecord(
        {
          date: input.date,
          goal: safeGoal,
          goalUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          intakes: [],
        },
        defaultGoal,
      );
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
  const existing = records.find((record) => record.date === input.date);
  const base = existing
    ? normalizeDailyWaterRecord(existing, defaultGoal)
    : normalizeDailyWaterRecord(
        {
          date: input.date,
          goal: defaultGoal,
          goalUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          intakes: [],
        },
        defaultGoal,
      );

  let changed = false;
  let deletedIntake: WaterIntake | undefined;

  const nextIntakes = base.intakes.map((intake) => {
    if (intake.intakeId !== input.intakeId) {
      return intake;
    }

    if (intake.deletedAt) {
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
  const existing = records.find((record) => record.date === input.date);
  const base = existing
    ? normalizeDailyWaterRecord(existing, defaultGoal)
    : normalizeDailyWaterRecord(
        {
          date: input.date,
          goal: defaultGoal,
          goalUpdatedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          intakes: [],
        },
        defaultGoal,
      );

  let changed = false;
  let restoredIntake: WaterIntake | undefined;

  const nextIntakes = base.intakes.map((intake) => {
    if (intake.intakeId !== input.intake.intakeId) {
      return intake;
    }

    if (!intake.deletedAt) {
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

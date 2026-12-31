import { describe, expect, it } from 'vitest';

describe('waterModel', () => {
  it('merges same-day intakes from two devices without dropping either intake', async () => {
    const mod = await import('./waterModel');

    const left = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T09:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T09:00:00.000Z',
        },
      ],
    });
    const right = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-b',
          time: '10:00',
          amount: 500,
          createdAt: '2026-03-01T10:00:00.000Z',
          updatedAt: '2026-03-01T10:00:00.000Z',
        },
      ],
    });

    const merged = mod.mergeWaterRecords(left, right);

    expect(merged.amount).toBe(700);
    expect(merged.intakes.map((intake) => intake.intakeId).sort()).toEqual([
      'intake-a',
      'intake-b',
    ]);
  });

  it('applies goal last-write-wins without overwriting intake history', async () => {
    const mod = await import('./waterModel');

    const left = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T09:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T09:00:00.000Z',
        },
      ],
    });
    const right = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2500,
      goalUpdatedAt: '2026-03-01T11:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T11:00:00.000Z',
      intakes: [],
    });

    const merged = mod.mergeWaterRecords(left, right);

    expect(merged.goal).toBe(2500);
    expect(merged.goalUpdatedAt).toBe('2026-03-01T11:00:00.000Z');
    expect(merged.amount).toBe(200);
    expect(merged.intakes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          intakeId: 'intake-a',
          deletedAt: null,
        }),
      ]),
    );
  });

  it('propagates single-intake tombstones by intakeId', async () => {
    const mod = await import('./waterModel');

    const left = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T09:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T09:00:00.000Z',
        },
      ],
    });
    const right = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T10:30:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T10:30:00.000Z',
          deletedAt: '2026-03-01T10:30:00.000Z',
        },
      ],
    });

    const merged = mod.mergeWaterRecords(left, right);
    const deletedIntake = merged.intakes.find(
      (intake) => intake.intakeId === 'intake-a',
    );

    expect(deletedIntake?.deletedAt).toBe('2026-03-01T10:30:00.000Z');
    expect(merged.amount).toBe(0);
  });

  it('soft deletes a single intake without dropping the rest of the day record', async () => {
    const mod = await import('./waterModel');

    const existing = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T09:00:00.000Z',
        },
        {
          intakeId: 'intake-b',
          time: '10:00',
          amount: 500,
          createdAt: '2026-03-01T10:00:00.000Z',
          updatedAt: '2026-03-01T10:00:00.000Z',
        },
      ],
    });

    const result = mod.softDeleteWaterIntakeFromRecords(
      [existing],
      {
        date: '2026-03-01',
        intakeId: 'intake-a',
      },
      {
        nowIso: '2026-03-01T10:30:00.000Z',
      },
    );

    expect(result.changed).toBe(true);
    expect(result.intake).toEqual(
      expect.objectContaining({
        intakeId: 'intake-a',
        deletedAt: '2026-03-01T10:30:00.000Z',
      }),
    );
    expect(result.record.amount).toBe(500);
    expect(result.record.intakes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          intakeId: 'intake-b',
          deletedAt: null,
        }),
      ]),
    );
  });

  it('falls back invalid or out-of-range water goals to defaultGoal', async () => {
    const mod = await import('./waterModel');

    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 0 }, 2000).goal).toBe(2000);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: -500 }, 2000).goal).toBe(2000);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 50 }, 1800).goal).toBe(500);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 25000 }, 2000).goal).toBe(5000);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: Number.NaN }, 2000).goal).toBe(2000);

    const updated = mod.setWaterGoalOnRecords(
      [],
      { date: '2026-03-01', goal: 0 },
      { defaultGoal: 2200, nowIso: '2026-03-01T08:00:00.000Z' },
    );
    expect(updated.record.goal).toBe(2200);
  });

  it('uses local clock time by default, pads single-digit hours, rejects invalid times, and sorts legacy intakes locally', async () => {
    const mod = await import('./waterModel');
    const localSample = new Date(2026, 2, 1, 10, 30, 0);

    const added = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-01', amount: 300 },
      { nowIso: localSample.toISOString() },
    );
    expect(added.intake.time).toBe('10:30');

    const padded = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-01', amount: 250, time: '9:05' },
      { nowIso: localSample.toISOString() },
    );
    expect(padded.intake.time).toBe('09:05');

    const invalid = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-01', amount: 250, time: '29:99' },
      { nowIso: localSample.toISOString() },
    );
    expect(invalid.intake.time).toBe('00:00');

    const legacy = mod.normalizeDailyWaterRecord({
      date: '2026-03-01',
      intakes: [
        { intakeId: 'legacy-9am', time: '09:00', amount: 200 },
        { intakeId: 'later-10am', time: '10:00', amount: 200, createdAt: new Date(2026, 2, 1, 10, 0, 0).toISOString() },
      ],
    } as unknown as Parameters<typeof mod.normalizeDailyWaterRecord>[0]);
    expect(legacy.intakes.map((item) => item.intakeId)).toEqual(['legacy-9am', 'later-10am']);
  });

  it('HLT-6: lets a newer restored water intake beat an older soft-delete tombstone during merge', async () => {
    const mod = await import('./waterModel');

    const deletedCopy = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-restored',
          time: '09:00',
          amount: 350,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T10:00:00.000Z',
          deletedAt: '2026-03-01T10:00:00.000Z',
        },
      ],
    });
    const restoredCopy = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      goalUpdatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T11:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-restored',
          time: '09:00',
          amount: 350,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T11:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    const mergedLR = mod.mergeWaterRecords(deletedCopy, restoredCopy);
    expect(mergedLR.amount).toBe(350);
    expect(mergedLR.intakes[0]).toMatchObject({
      intakeId: 'intake-restored',
      deletedAt: null,
      updatedAt: '2026-03-01T11:00:00.000Z',
    });

    const mergedRL = mod.mergeWaterRecords(restoredCopy, deletedCopy);
    expect(mergedRL.amount).toBe(350);
    expect(mergedRL.intakes[0]).toMatchObject({
      intakeId: 'intake-restored',
      deletedAt: null,
      updatedAt: '2026-03-01T11:00:00.000Z',
    });
  });

  it('T11-07: exports unified 500..5000 goal constants, clamps goals cleanly, and eliminates float drift and negative amounts', async () => {
    const mod = await import('./waterModel');

    expect(mod.MIN_WATER_GOAL_ML).toBe(500);
    expect(mod.MAX_WATER_GOAL_ML).toBe(5000);
    expect(mod.DEFAULT_WATER_GOAL_ML).toBe(2000);

    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 499 }, 2000).goal).toBe(500);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 500 }, 2000).goal).toBe(500);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 5000 }, 2000).goal).toBe(5000);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 5001 }, 2000).goal).toBe(5000);

    expect(mod.clampWaterGoal(120)).toBe(500);
    expect(mod.clampWaterGoal(8000)).toBe(5000);
    expect(mod.clampWaterGoal(2499.6)).toBe(2500);
    expect(mod.clampWaterGoal(Number.NaN, 1800)).toBe(1800);

    const addedFloat = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-01', amount: 250.00000000000003, time: '09:00' },
      { nowIso: '2026-03-01T09:00:00.000Z' },
    );
    expect(addedFloat.intake.amount).toBe(250);
    expect(addedFloat.record.amount).toBe(250);

    const addedMoreFloat = mod.addWaterIntakeToRecords(
      addedFloat.records,
      { date: '2026-03-01', amount: 300.2, time: '10:00' },
      { nowIso: '2026-03-01T10:00:00.000Z' },
    );
    expect(addedMoreFloat.intake.amount).toBe(300);
    expect(addedMoreFloat.record.amount).toBe(550);

    const negativeIntake = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-02', amount: -150, time: '10:00' },
      { nowIso: '2026-03-02T10:00:00.000Z' },
    );
    expect(negativeIntake.intake.amount).toBe(0);
    expect(negativeIntake.record.amount).toBe(0);
  });

  it('T11-07: buildSetDailyWaterAmountRecords adjusts >50 intakes to exact target in a single batch', async () => {
    const mod = await import('./waterModel');

    const manyIntakes = Array.from({ length: 65 }, (_, index) => ({
      intakeId: `intake-${String(index).padStart(2, '0')}`,
      time: '09:00',
      amount: 20,
      createdAt: `2026-03-01T09:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      updatedAt: `2026-03-01T09:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      deletedAt: null,
    }));

    const initial = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      intakes: manyIntakes,
    });
    expect(initial.amount).toBe(1300);

    // Reduce 1300 mL (65 x 20 mL) down to 450 mL in a single batch (deletes 43 intakes, adds 10 mL remainder)
    const reduced = mod.buildSetDailyWaterAmountRecords(
      [initial],
      { date: '2026-03-01', targetAmount: 450, time: '12:00' },
      { nowIso: '2026-03-01T12:00:00.000Z' },
    );
    expect(reduced.changed).toBe(true);
    expect(reduced.record.amount).toBe(450);
    expect(reduced.deletedIntakes).toHaveLength(43);
    expect(reduced.addedIntake?.amount).toBe(10);

    // No-op when already at target
    const noop = mod.buildSetDailyWaterAmountRecords(
      reduced.records,
      { date: '2026-03-01', targetAmount: 450 },
      { nowIso: '2026-03-01T12:05:00.000Z' },
    );
    expect(noop.changed).toBe(false);

    // Increase up to 800 mL
    const increased = mod.buildSetDailyWaterAmountRecords(
      reduced.records,
      { date: '2026-03-01', targetAmount: 800, time: '13:00' },
      { nowIso: '2026-03-01T13:00:00.000Z' },
    );
    expect(increased.changed).toBe(true);
    expect(increased.record.amount).toBe(800);
    expect(increased.addedIntake?.amount).toBe(350);

    // Clear down to 0 mL
    const cleared = mod.buildSetDailyWaterAmountRecords(
      increased.records,
      { date: '2026-03-01', targetAmount: 0 },
      { nowIso: '2026-03-01T14:00:00.000Z' },
    );
    expect(cleared.changed).toBe(true);
    expect(cleared.record.amount).toBe(0);
    expect(cleared.record.intakes.every((item) => item.deletedAt !== null)).toBe(true);
  });

  it('AUD-039: caps single water amounts at 20,000 mL and rejects negative setDailyWaterAmount without wiping intakes', async () => {
    const mod = await import('./waterModel');
    const { createWellnessCommands } = await import('./wellness');

    const capped = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-01', amount: 999999, time: '09:00' },
      { nowIso: '2026-03-01T09:00:00.000Z' },
    );
    expect(capped.intake.amount).toBe(20000);
    expect(capped.record.amount).toBe(20000);

    const existing = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-01',
      date: '2026-03-01',
      goal: 2000,
      intakes: [
        {
          intakeId: 'i1',
          time: '09:00',
          amount: 400,
          createdAt: '2026-03-01T09:00:00.000Z',
          updatedAt: '2026-03-01T09:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    let store = [existing];
    let writeCalls = 0;
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (r) => r,
        readDietRecords: async () => [],
        writeDietRecords: async (r) => r,
        readDietFavorites: async () => [],
        writeDietFavorites: async (r) => r,
        readWaterRecords: async () => store,
        writeWaterRecords: async (r) => {
          writeCalls += 1;
          store = r;
          return r;
        },
      },
    });

    await expect(commands.setDailyWaterAmount('2026-03-01', -200)).rejects.toThrow('饮水量不能为负数');
    expect(writeCalls).toBe(0);
    expect(store[0].amount).toBe(400);
    expect(store[0].intakes[0].deletedAt).toBeNull();
  });

  it('LM-073 (Q7): throws WaterDailyLimitExceededError when daily sum exceeds 20,000 mL and clamps normalized sum', async () => {
    const mod = await import('./waterModel');

    const first = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-02', amount: 19_500, time: '09:00' },
      { nowIso: '2026-03-02T09:00:00.000Z' },
    );
    expect(() =>
      mod.addWaterIntakeToRecords(
        first.records,
        { date: '2026-03-02', amount: 600, time: '10:00' },
        { nowIso: '2026-03-02T10:00:00.000Z' },
      ),
    ).toThrow(mod.WaterDailyLimitExceededError);

    const oversized = mod.normalizeDailyWaterRecord({
      id: 'water:2026-03-03',
      date: '2026-03-03',
      goal: 2000,
      intakes: [
        { intakeId: 'a', time: '08:00', amount: 15_000, createdAt: '2026-03-03T08:00:00.000Z', updatedAt: '2026-03-03T08:00:00.000Z' },
        { intakeId: 'b', time: '09:00', amount: 10_000, createdAt: '2026-03-03T09:00:00.000Z', updatedAt: '2026-03-03T09:00:00.000Z' },
      ],
    });
    expect(oversized.amount).toBe(20_000);
  });

  it('does not resurrect intakes from a soft-deleted DailyWater row and folds duplicate same-date records before mutating', async () => {
    const mod = await import('./waterModel');

    const softDeletedDay = mod.normalizeDailyWaterRecord({
      id: 'water:2026-05-01',
      date: '2026-05-01',
      goal: 2000,
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
      deletedAt: '2026-05-01T09:00:00.000Z',
      intakes: [
        {
          intakeId: 'old-1000',
          time: '08:30',
          amount: 1000,
          createdAt: '2026-05-01T08:30:00.000Z',
          updatedAt: '2026-05-01T08:30:00.000Z',
          deletedAt: null,
        },
      ],
    });

    // Adding +200 mL to a soft-deleted day must start from 0 -> 200 mL, NOT resurrect old 1000 -> 1200 mL
    const added = mod.addWaterIntakeToRecords(
      [softDeletedDay],
      { date: '2026-05-01', amount: 200, time: '10:00' },
      { nowIso: '2026-05-01T10:00:00.000Z' },
    );
    expect(added.record.deletedAt).toBeNull();
    expect(added.record.amount).toBe(200);

    // Setting water goal on a soft-deleted day must not resurrect old 1000 mL
    const goalUpdated = mod.setWaterGoalOnRecords(
      [softDeletedDay],
      { date: '2026-05-01', goal: 2500 },
      { nowIso: '2026-05-01T10:05:00.000Z' },
    );
    expect(goalUpdated.record.deletedAt).toBeNull();
    expect(goalUpdated.record.goal).toBe(2500);
    expect(goalUpdated.record.amount).toBe(0);

    // buildSetDailyWaterAmountRecords with target === old deleted amount (1000) must NOT no-op leaving record deleted
    const setAmount = mod.buildSetDailyWaterAmountRecords(
      [softDeletedDay],
      { date: '2026-05-01', targetAmount: 1000, time: '11:00' },
      { nowIso: '2026-05-01T11:00:00.000Z' },
    );
    expect(setAmount.changed).toBe(true);
    expect(setAmount.record.deletedAt).toBeNull();
    expect(setAmount.record.amount).toBe(1000);

    // Duplicate same-date records (older first, newer second): adding +200 mL must fold both records instead of dropping the newer 1400 mL record
    const olderDup = mod.normalizeDailyWaterRecord({
      id: 'water:2026-05-02:old',
      date: '2026-05-02',
      goal: 2000,
      updatedAt: '2026-05-02T08:00:00.000Z',
      intakes: [
        {
          intakeId: 'dup-old',
          time: '08:00',
          amount: 200,
          createdAt: '2026-05-02T08:00:00.000Z',
          updatedAt: '2026-05-02T08:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const newerDup = mod.normalizeDailyWaterRecord({
      id: 'water:2026-05-02:new',
      date: '2026-05-02',
      goal: 2500,
      goalUpdatedAt: '2026-05-02T12:00:00.000Z',
      updatedAt: '2026-05-02T12:00:00.000Z',
      intakes: [
        {
          intakeId: 'dup-new',
          time: '12:00',
          amount: 1400,
          createdAt: '2026-05-02T12:00:00.000Z',
          updatedAt: '2026-05-02T12:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const mergedAdd = mod.addWaterIntakeToRecords(
      [olderDup, newerDup],
      { date: '2026-05-02', amount: 200, time: '14:00' },
      { nowIso: '2026-05-02T14:00:00.000Z' },
    );
    expect(mergedAdd.records).toHaveLength(1);
    expect(mergedAdd.record.amount).toBe(1800);
    expect(mergedAdd.record.goal).toBe(2500);
  });

  it('AUD-035: restoreWaterIntakeToRecords enforces MAX_WATER_AMOUNT_ML cap', async () => {
    const mod = await import('./waterModel');
    const added = mod.addWaterIntakeToRecords(
      [],
      { date: '2026-03-04', amount: 18_000, time: '09:00' },
      { nowIso: '2026-03-04T09:00:00.000Z' },
    );
    expect(() =>
      mod.restoreWaterIntakeToRecords(
        added.records,
        {
          date: '2026-03-04',
          intake: {
            intakeId: 'old-deleted',
            time: '08:00',
            amount: 3_000,
            createdAt: '2026-03-04T08:00:00.000Z',
            updatedAt: '2026-03-04T08:30:00.000Z',
            deletedAt: '2026-03-04T08:30:00.000Z',
          },
        },
        { nowIso: '2026-03-04T10:00:00.000Z' },
      ),
    ).toThrow(mod.WaterDailyLimitExceededError);
  });
});

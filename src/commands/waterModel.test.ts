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
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 50 }, 1800).goal).toBe(1800);
    expect(mod.normalizeDailyWaterRecord({ date: '2026-03-01', goal: 25000 }, 2000).goal).toBe(2000);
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
    });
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
});

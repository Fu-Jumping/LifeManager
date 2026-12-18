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
});

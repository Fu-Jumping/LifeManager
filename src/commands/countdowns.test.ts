import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown } from '../types';
import { createCountdownCommands } from './countdowns';
import {
  createCountdownRepository,
  type CountdownRepository,
} from '../repositories/countdownRepository';
import type { AppRepository } from '../repositories/appRepository';

const buildCountdown = (overrides: Partial<Countdown> = {}): Countdown => ({
  id: 'countdown-1',
  title: '期末考试',
  targetDate: '2026-08-10 09:00:00',
  category: 'Exam',
  color: '#722ed1',
  createdAt: '2026-08-01T08:00:00.000Z',
  ...overrides,
});

const createFakeRepository = (initial: Countdown[] = []) => {
  let countdowns = [...initial];
  const repository: CountdownRepository = {
    readAll: vi.fn(async () => countdowns.filter((item) => !item.deletedAt)),
    readAllRaw: vi.fn(async () => [...countdowns]),
    writeAll: vi.fn(async (next) => {
      countdowns = next;
      return next;
    }),
    findById: vi.fn(async (id) => countdowns.find((item) => item.id === id && !item.deletedAt)),
  };
  return { repository, getStored: () => countdowns };
};

describe('countdown commands', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T08:00:00.000Z'));
  });

  it('creates a countdown and generates id and createdAt', async () => {
    const { repository } = createFakeRepository();
    const commands = createCountdownCommands({ countdownRepo: repository });

    const result = await commands.saveCountdown({
      title: '旅行',
      targetDate: '2026-08-20 00:00:00',
      category: 'Trip',
    });

    expect(result.created).toBe(true);
    expect(result.countdown.id).toEqual(expect.any(String));
    expect(result.countdown.createdAt).toBe('2026-08-01T08:00:00.000Z');
    expect(repository.writeAll).toHaveBeenCalledWith([result.countdown]);
  });

  it('keeps createdAt when editing an existing countdown', async () => {
    const existing = buildCountdown();
    const { repository } = createFakeRepository([existing]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    const result = await commands.saveCountdown({
      id: existing.id,
      title: '期末考试（已改期）',
      targetDate: '2026-08-12 09:00:00',
      category: existing.category,
    }, '2026-08-02T08:00:00.000Z');

    expect(result.created).toBe(false);
    expect(result.countdown.createdAt).toBe(existing.createdAt);
    expect(result.countdown.title).toBe('期末考试（已改期）');
  });

  it('does not duplicate a repeated save and preserves unknown fields', async () => {
    const existing = buildCountdown({ color: '#123456' });
    const { repository } = createFakeRepository([existing]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    const result = await commands.saveCountdown({
      id: existing.id,
      title: '更新标题',
      targetDate: existing.targetDate,
      category: existing.category,
    });

    expect(result.countdowns).toHaveLength(1);
    expect(result.countdown.color).toBe('#123456');
  });

  it('returns unchanged data when deleting an unknown id', async () => {
    const existing = buildCountdown();
    const { repository } = createFakeRepository([existing]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    const result = await commands.deleteCountdown('missing');

    expect(result.changed).toBe(false);
    expect(result.countdowns).toEqual([existing]);
    expect(repository.writeAll).not.toHaveBeenCalled();
  });

  // 决策 P-2：一句话备忘（motto）仅本地存储，保存往返不丢；清空后从条目移除。
  it('keeps the local motto through a save round trip and drops it when cleared', async () => {
    const { repository } = createFakeRepository();
    const commands = createCountdownCommands({ countdownRepo: repository });

    const created = await commands.saveCountdown({
      title: '英语六级全国统考',
      targetDate: '2026-12-12 00:00:00',
      category: 'Exam',
      motto: '稳步每天一套题',
    });

    expect(created.countdown.motto).toBe('稳步每天一套题');
    expect(created.countdowns).toEqual([created.countdown]);

    const updated = await commands.saveCountdown({
      id: created.countdown.id,
      title: created.countdown.title,
      targetDate: created.countdown.targetDate,
      category: created.countdown.category,
      motto: '',
    });

    expect(updated.countdown.motto).toBeUndefined();
    expect(JSON.parse(JSON.stringify(updated.countdown)).motto).toBeUndefined();
  });

  it('writes through the app repository so DB_UPDATED_EVENT is emitted', async () => {
    const originalApi = window.electronAPI;
    const db = { countdowns: [] as Countdown[] };
    const dbUpdate = vi.fn(async (key: string, value: unknown) => {
      (db as Record<string, unknown>)[key] = value;
      return db;
    });
    window.electronAPI = {
      ...(originalApi ?? {}),
      dbRead: vi.fn(async () => db),
      dbUpdate,
    } as unknown as Window['electronAPI'];

    const events: Event[] = [];
    const listener = (event: Event) => events.push(event);
    window.addEventListener('lifemanager:db-updated', listener);

    try {
      const commands = createCountdownCommands();
      await commands.saveCountdown({
        title: '事件测试',
        targetDate: '2026-08-20 00:00:00',
        category: 'Life',
      }, '2026-08-01T08:00:00.000Z');

      expect(dbUpdate).toHaveBeenCalledWith('countdowns', expect.any(Array));
      expect(events).toHaveLength(1);
      expect((events[0] as CustomEvent).detail.key).toBe('countdowns');
    } finally {
      window.removeEventListener('lifemanager:db-updated', listener);
      window.electronAPI = originalApi;
    }
  });

  it('serializes concurrent saveCountdown calls without losing either countdown', async () => {
    vi.useRealTimers();
    let countdowns: Countdown[] = [];
    const repository: CountdownRepository = {
      readAll: vi.fn(async () => {
        const snapshot = countdowns.filter((item) => !item.deletedAt);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return snapshot;
      }),
      readAllRaw: vi.fn(async () => {
        const snapshot = [...countdowns];
        await new Promise((resolve) => setTimeout(resolve, 10));
        return snapshot;
      }),
      writeAll: vi.fn(async (next) => {
        countdowns = next;
        return next;
      }),
      findById: vi.fn(async (id) => countdowns.find((item) => item.id === id && !item.deletedAt)),
    };
    const commands = createCountdownCommands({ countdownRepo: repository });

    await Promise.all([
      commands.saveCountdown({
        id: 'cd-1',
        title: 'First',
        targetDate: '2026-09-01 00:00:00',
        category: 'Life',
      }),
      commands.saveCountdown({
        id: 'cd-2',
        title: 'Second',
        targetDate: '2026-09-02 00:00:00',
        category: 'Work',
      }),
    ]);

    expect(countdowns.map((item) => item.id)).toEqual(['cd-1', 'cd-2']);
  });

  it('STOR-9: preserves soft-deleted tombstones on create, update, and soft-delete writes while returning only active items', async () => {
    const aiDeletedTombstone = buildCountdown({
      id: 'cd-ai-deleted',
      title: 'AI 软删倒数日',
      updatedAt: '2026-08-01T07:30:00.000Z',
      deletedAt: '2026-08-01T07:30:00.000Z',
    });
    const activeExisting = buildCountdown({
      id: 'cd-active',
      title: '进行中倒数日',
      updatedAt: '2026-08-01T07:00:00.000Z',
      deletedAt: null,
    });
    const { repository, getStored } = createFakeRepository([aiDeletedTombstone, activeExisting]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    // 1. 新建倒数日：写入保留已有墓碑，返回结果仅含有效项
    const created = await commands.saveCountdown({
      id: 'cd-created',
      title: '新建倒数日',
      targetDate: '2026-08-25 00:00:00',
      category: 'Life',
    }, '2026-08-01T08:10:00.000Z');
    expect(created.countdowns.map((item) => item.id)).toEqual(['cd-active', 'cd-created']);
    expect(getStored().find((item) => item.id === 'cd-ai-deleted')).toEqual(aiDeletedTombstone);

    // 2. 编辑已有倒数日：写入保留已有墓碑，返回结果仅含有效项
    const updated = await commands.saveCountdown({
      id: 'cd-active',
      title: '进行中倒数日（已更新）',
      targetDate: activeExisting.targetDate,
      category: activeExisting.category,
    }, '2026-08-01T08:20:00.000Z');
    expect(updated.countdowns.map((item) => item.id)).toEqual(['cd-active', 'cd-created']);
    expect(getStored().find((item) => item.id === 'cd-ai-deleted')).toEqual(aiDeletedTombstone);

    // 3. 删除有效倒数日：写入软删标记 deletedAt 并保留原有墓碑
    const deleted = await commands.deleteCountdown('cd-active', '2026-08-01T08:30:00.000Z');
    expect(deleted.changed).toBe(true);
    expect(deleted.countdown?.deletedAt).toBe('2026-08-01T08:30:00.000Z');
    expect(deleted.countdowns.map((item) => item.id)).toEqual(['cd-created']);
    expect(getStored().find((item) => item.id === 'cd-active')).toMatchObject({
      id: 'cd-active',
      updatedAt: '2026-08-01T08:30:00.000Z',
      deletedAt: '2026-08-01T08:30:00.000Z',
    });
    expect(getStored().find((item) => item.id === 'cd-ai-deleted')).toEqual(aiDeletedTombstone);

    // 4. 重复删除已软删墓碑：不改写原墓碑时间戳（保护 AI 撤销指纹）
    const writeCountBefore = (repository.writeAll as ReturnType<typeof vi.fn>).mock.calls.length;
    const repeatedDelete = await commands.deleteCountdown('cd-ai-deleted', '2026-08-01T09:00:00.000Z');
    expect(repeatedDelete.changed).toBe(false);
    expect(repeatedDelete.countdowns.map((item) => item.id)).toEqual(['cd-created']);
    expect((repository.writeAll as ReturnType<typeof vi.fn>).mock.calls.length).toBe(writeCountBefore);
    expect(getStored().find((item) => item.id === 'cd-ai-deleted')).toEqual(aiDeletedTombstone);

    // 5. rejectIfDeleted=true 时拒绝覆盖已软删墓碑
    await expect(
      commands.saveCountdown(
        {
          id: 'cd-ai-deleted',
          title: '不应复活',
          targetDate: '2026-08-20 00:00:00',
          category: 'Exam',
        },
        '2026-08-01T09:10:00.000Z',
        { rejectIfDeleted: true },
      ),
    ).rejects.toThrow('该倒数日已被删除');
    expect(getStored().find((item) => item.id === 'cd-ai-deleted')).toEqual(aiDeletedTombstone);
  });

  it('STOR-9: countdownRepository.readAllRaw returns tombstones while readAll and findById filter them out', async () => {
    const rawItems: Countdown[] = [
      buildCountdown({ id: 'cd-live', deletedAt: null }),
      buildCountdown({ id: 'cd-tombstone', deletedAt: '2026-08-01T07:00:00.000Z' }),
    ];
    const appRepo = {
      readCollection: vi.fn(async () => rawItems),
      writeCollection: vi.fn(async () => ({ countdowns: rawItems })),
    } as unknown as AppRepository;

    const repo = createCountdownRepository({ appRepo });
    expect((await repo.readAllRaw()).map((item) => item.id)).toEqual(['cd-live', 'cd-tombstone']);
    expect((await repo.readAll()).map((item) => item.id)).toEqual(['cd-live']);
    expect(await repo.findById('cd-live')).toMatchObject({ id: 'cd-live' });
    expect(await repo.findById('cd-tombstone')).toBeUndefined();
  });

  it('T07-07: normalizes all-day targetDate to pure YYYY-MM-DD and persists/clears repeatYearly', async () => {
    const { repository } = createFakeRepository();
    const commands = createCountdownCommands({ countdownRepo: repository });

    const created = await commands.saveCountdown({
      title: '妈妈生日',
      targetDate: '2026-09-12T00:00:00.000Z',
      isAllDay: true,
      repeatYearly: true,
      category: 'Birthday',
    });

    expect(created.countdown.targetDate).toBe('2026-09-12');
    expect(created.countdown.repeatYearly).toBe(true);

    const updated = await commands.saveCountdown({
      id: created.countdown.id,
      title: '妈妈生日',
      targetDate: '2026-09-12',
      isAllDay: true,
      repeatYearly: false,
      category: 'Birthday',
    });
    expect(updated.countdown.repeatYearly).toBeUndefined();
  });

  it('TM-16: overwrites stale isAllDay when switching targetDate format without explicit isAllDay', async () => {
    const timedExisting = buildCountdown({
      id: 'cd-switch-allday',
      targetDate: '2026-08-10 09:00:00',
      isAllDay: false,
    });
    const { repository } = createFakeRepository([timedExisting]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    const toAllDay = await commands.saveCountdown({
      id: timedExisting.id,
      title: timedExisting.title,
      targetDate: '2026-08-10',
      category: timedExisting.category,
    });
    expect(toAllDay.countdown.isAllDay).toBe(true);

    const backToTimed = await commands.saveCountdown({
      id: timedExisting.id,
      title: timedExisting.title,
      targetDate: '2026-08-10 15:30:00',
      category: timedExisting.category,
    });
    expect(backToTimed.countdown.isAllDay).toBe(false);
  });
});

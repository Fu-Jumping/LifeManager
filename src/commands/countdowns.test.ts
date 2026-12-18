import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown } from '../types';
import { createCountdownCommands } from './countdowns';
import type { CountdownRepository } from '../repositories/countdownRepository';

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
    readAll: vi.fn(async () => countdowns),
    writeAll: vi.fn(async (next) => {
      countdowns = next;
      return next;
    }),
    findById: vi.fn(async (id) => countdowns.find((item) => item.id === id)),
  };
  return repository;
};

describe('countdown commands', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T08:00:00.000Z'));
  });

  it('creates a countdown and generates id and createdAt', async () => {
    const repository = createFakeRepository();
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
    const repository = createFakeRepository([existing]);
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
    const repository = createFakeRepository([existing]);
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
    const repository = createFakeRepository([existing]);
    const commands = createCountdownCommands({ countdownRepo: repository });

    const result = await commands.deleteCountdown('missing');

    expect(result.changed).toBe(false);
    expect(result.countdowns).toEqual([existing]);
    expect(repository.writeAll).not.toHaveBeenCalled();
  });

  // 决策 P-2：一句话备忘（motto）仅本地存储，保存往返不丢；清空后从条目移除。
  it('keeps the local motto through a save round trip and drops it when cleared', async () => {
    const repository = createFakeRepository();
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
    } as Window['electronAPI'];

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
        const snapshot = [...countdowns];
        await new Promise((resolve) => setTimeout(resolve, 10));
        return snapshot;
      }),
      writeAll: vi.fn(async (next) => {
        countdowns = next;
        return next;
      }),
      findById: vi.fn(async (id) => countdowns.find((item) => item.id === id)),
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
});

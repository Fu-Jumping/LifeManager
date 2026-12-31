import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalTemplateStore } from '../services/dailyJournalTemplates';

const persistMock = vi.fn();
const loadMock = vi.fn<() => JournalTemplateStore>();
const resolveMock = vi.fn();

vi.mock('../services/db', () => ({
  getDB: vi.fn(async () => ({ settings: {} })),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../services/dailyJournalTemplates', () => ({
  JOURNAL_TEMPLATES_CHANGED_EVENT: 'lifemanager:journal-templates-changed',
  loadJournalTemplateStore: () => loadMock(),
  resolveJournalTemplateStore: () => resolveMock(),
  persistJournalTemplateStore: (store: JournalTemplateStore) => persistMock(store),
  saveJournalTemplateStore: vi.fn(() => true),
}));

import { useDailyJournalTemplates } from './useDailyJournalTemplates';

const makeStore = (label: string): JournalTemplateStore => ({
  version: 2,
  defaultTemplateId: `tpl-${label}`,
  autoApplyOnNewDay: false,
  customTemplates: [
    {
      id: `tpl-${label}`,
      name: `模板-${label}`,
      content: `内容-${label}`,
      isPreset: false,
      updatedAt: '2026-05-10T08:00:00.000Z',
    },
  ],
});

describe('useDailyJournalTemplates (LM-084)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const initial = makeStore('init');
    loadMock.mockReturnValue(initial);
    resolveMock.mockReturnValue({ store: initial, needsDbMigration: false });
  });

  it('does not roll back newer successful save B when earlier queued save A fails', async () => {
    const storeA = makeStore('A');
    const storeB = makeStore('B');

    let resolveA!: (value: { ok: false; error: Error }) => void;
    let resolveB!: (value: { ok: true; store: JournalTemplateStore }) => void;

    persistMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));

    const { result } = renderHook(() => useDailyJournalTemplates(null, { skipInitialLoad: true }));

    let promiseA!: Promise<boolean>;
    let promiseB!: Promise<boolean>;
    act(() => {
      promiseA = result.current.saveStore(storeA);
      promiseB = result.current.saveStore(storeB);
    });

    expect(result.current.store.defaultTemplateId).toBe('tpl-B');

    // saveQueueRef 串联异步保存，先让微任务触发 persistMock(storeA)
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      resolveA({ ok: false, error: new Error('save A failed') });
      await promiseA;
    });

    // A 失败时因已有更新的 B，不得回退状态或显示 A 的报错
    expect(result.current.store.defaultTemplateId).toBe('tpl-B');
    expect(result.current.lastError).toBeNull();

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      resolveB({ ok: true, store: storeB });
      await promiseB;
    });

    expect(result.current.store.defaultTemplateId).toBe('tpl-B');
    expect(result.current.lastError).toBeNull();
  });

  it('ignores intermediate DB_UPDATED_EVENT and JOURNAL_TEMPLATES_CHANGED_EVENT broadcasts while queued saves are still in flight', async () => {
    const storeA = makeStore('A');
    const storeB = makeStore('B');

    let resolveA!: (value: { ok: true; store: JournalTemplateStore }) => void;
    let resolveB!: (value: { ok: true; store: JournalTemplateStore }) => void;
    persistMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));

    const { result } = renderHook(() => useDailyJournalTemplates(null, { skipInitialLoad: true }));

    let promiseA!: Promise<boolean>;
    let promiseB!: Promise<boolean>;
    act(() => {
      promiseA = result.current.saveStore(storeA);
      promiseB = result.current.saveStore(storeB);
    });
    expect(result.current.store.defaultTemplateId).toBe('tpl-B');

    await act(async () => {
      await Promise.resolve();
    });

    // Save A commits and triggers stale DB/custom broadcasts while Save B is still queued
    loadMock.mockReturnValue(storeA);
    resolveMock.mockReturnValue({ store: storeA, needsDbMigration: false });
    await act(async () => {
      resolveA({ ok: true, store: storeA });
      window.dispatchEvent(new CustomEvent('lifemanager:journal-templates-changed', { detail: storeA }));
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'settings' } }));
      await promiseA;
    });

    // Optimistic state for queued Save B must NOT regress to Save A
    expect(result.current.store.defaultTemplateId).toBe('tpl-B');

    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      resolveB({ ok: true, store: storeB });
      await promiseB;
    });
    expect(result.current.store.defaultTemplateId).toBe('tpl-B');
  });
});

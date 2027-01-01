import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import {
  applyGuardedProfileMutation,
  consolidateMemories,
  containsSensitiveCredential,
  isBarnumOrVagueStatement,
  saveGuardedMemoryFact,
} from '../memoryEngine';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';

const createHarness = (seedDemoData = true) => {
  const driver = createInMemorySqlDriver();
  const notesFs = createNotesFilesystem({
    backend: createInMemoryNotesBackend(),
    anchorDate: MOBILE_ANCHOR_DATE,
  });
  const secretStore = createMobileSecretStore({ backend: createInMemorySecretBackend() });
  const adapter = createSqlitePlatformAdapter({
    driver,
    notesFs,
    secretStore,
    anchorDate: MOBILE_ANCHOR_DATE,
    seedDemoData,
    now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
  });
  return adapter;
};

describe('memoryEngine & patterns.correlate 5-day gate', () => {
  it('blocks Barnum statements and sensitive credentials from entering memory', async () => {
    expect(isBarnumOrVagueStatement('有时外向有时内向，内心细腻敏感')).toBe(true);
    expect(isBarnumOrVagueStatement('每天 23:15 前入睡，专注 50 分钟后休息')).toBe(false);
    expect(containsSensitiveCredential('我的密钥是 sk-1234567890abcdef1234').matched).toBe(true);
    expect(containsSensitiveCredential('上午 09:30 去图书馆复习分布式系统').matched).toBe(false);

    const adapter = createHarness(true);
    await adapter.db.getSnapshot();
    const { aiMemory } = adapter.getInternals();
    const iso = `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`;

    const barnumRes = await saveGuardedMemoryFact(aiMemory, {
      domain: 'profile',
      title: '性格特征',
      content: '有时外向有时内向，渴望进步又追求安稳',
      validFrom: MOBILE_ANCHOR_DATE,
      nowIso: iso,
    });
    expect(barnumRes.ok).toBe(false);

    const credRes = await saveGuardedMemoryFact(aiMemory, {
      domain: 'account',
      title: 'API 配置',
      content: '密码是 Pwd#998877',
      validFrom: MOBILE_ANCHOR_DATE,
      nowIso: iso,
    });
    expect(credRes.ok).toBe(false);
  });

  it('promotes episodic memories spanning >= 3 distinct days to semantic', async () => {
    const adapter = createHarness(false);
    await adapter.db.getSnapshot();
    const { aiMemory } = adapter.getInternals();
    const iso = `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`;

    for (const day of ['2026-12-29', '2026-12-30', '2026-12-31']) {
      await saveGuardedMemoryFact(aiMemory, {
        memoryType: 'episodic',
        domain: 'study',
        title: '晨间专注复习',
        content: '09:30 开始专注 50 分钟效果最好',
        tags: ['slot:study_peak_hours'],
        validFrom: day,
        nowIso: iso,
      });
    }

    const consolidated = await consolidateMemories(aiMemory, iso);
    expect(consolidated.promotedToSemantic).toBe(1);
    const active = await aiMemory.listMemoryItems({ includeInvalidated: false });
    expect(active.some((m) => m.memoryType === 'semantic' && m.tags.includes('auto_promoted'))).toBe(true);
  });

  it('protects user_locked profile fields by creating revision proposals', async () => {
    const adapter = createHarness(true);
    await adapter.db.getSnapshot();
    const { aiMemory } = adapter.getInternals();
    const iso = `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`;

    // Demo seed locks `chronotype_peak`
    const outcome = await applyGuardedProfileMutation(aiMemory, {
      fieldKey: 'chronotype_peak',
      category: '作息与精力',
      label: '高效专注黄金时段',
      proposedValue: '晚上 21:00–23:00 效率更高',
      rationale: '近 3 天晚间出现长段专注记录',
      evidenceRefs: [{ sourceType: 'focusLogs', sourceId: 'fl-test', date: MOBILE_ANCHOR_DATE }],
      actor: 'ai',
      nowIso: iso,
    });
    expect(outcome.kind).toBe('proposal_created');

    const field = await aiMemory.getProfileField('chronotype_peak');
    expect(field?.valueText).toContain('09:30–11:30');
    const proposals = await aiMemory.listProfileProposals('pending');
    expect(proposals.some((p) => p.fieldKey === 'chronotype_peak')).toBe(true);
  });

  it('enforces MIN_RELIABLE_SAMPLE_DAYS = 5 gate in patterns.correlate', async () => {
    // 1. Only 3 days of overlapping sleep & focus -> ineligible
    const sparseAdapter = createHarness(false);
    await sparseAdapter.db.getSnapshot();
    for (const day of ['2026-12-29', '2026-12-30', '2026-12-31']) {
      await sparseAdapter.db.upsertEntity('sleepRecords', {
        id: `sl-${day}`,
        date: day,
        bedTime: '23:30',
        wakeTime: '07:30',
        duration: 480,
        quality: 4,
        tags: [],
        createdAt: `${day}T08:00:00.000+08:00`,
        updatedAt: `${day}T08:00:00.000+08:00`,
        deletedAt: null,
      });
      await sparseAdapter.db.upsertEntity('focusLogs', {
        id: `fl-${day}`,
        date: day,
        startTime: '09:30',
        endTime: '10:30',
        duration: 60,
        tag: '学习',
        createdAt: `${day}T10:30:00.000+08:00`,
        updatedAt: `${day}T10:30:00.000+08:00`,
        deletedAt: null,
      });
    }
    const sparseRuntime = createMobileAgentRuntime({
      internals: sparseAdapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const sparseReport = await sparseRuntime.correlatePatterns(14);
    expect(sparseReport.minRequiredDays).toBe(5);
    expect(sparseReport.validSampleDays).toBe(3);
    expect(sparseReport.eligible).toBe(false);
    expect(sparseReport.metrics).toEqual([]);

    // 2. Demo seeded data has >= 5 days of sleep & focus -> eligible
    const denseAdapter = createHarness(true);
    await denseAdapter.db.getSnapshot();
    const denseRuntime = createMobileAgentRuntime({
      internals: denseAdapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const denseReport = await denseRuntime.correlatePatterns(14);
    expect(denseReport.minRequiredDays).toBe(5);
    expect(denseReport.validSampleDays).toBeGreaterThanOrEqual(5);
    expect(denseReport.eligible).toBe(true);
    expect(denseReport.metrics.length).toBeGreaterThan(0);

    const budget = await denseRuntime.getEnergyBudget(MOBILE_ANCHOR_DATE);
    expect(budget.date).toBe(MOBILE_ANCHOR_DATE);
    expect(budget.availableFocusMinutes).toBeGreaterThan(0);
  });
});

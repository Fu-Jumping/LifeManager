import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';

describe('冻结 MockPlatformAdapter 全链路演示能力', () => {
  it('预置 9 大业务域完整演示数据并支持行级写入、软删除与订阅通知', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const events: string[] = [];
    const unsubscribe = adapter.db.subscribe((ev) => events.push(ev.collection));

    const snap = await adapter.db.getSnapshot();
    expect(snap.tasks.length).toBeGreaterThanOrEqual(5);
    expect(snap.habits.length).toBeGreaterThanOrEqual(3);
    expect(snap.sleepRecords.length).toBe(5);
    expect(snap.focusLogs.length).toBeGreaterThanOrEqual(5);
    expect(snap.courses.length).toBeGreaterThanOrEqual(2);
    expect(snap.journals[MOBILE_ANCHOR_DATE]?.lifeLog).toContain('青竹移动端');

    const created = await adapter.db.upsertEntity('tasks', {
      id: 'unit-task-1',
      title: '验证任务写入',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      deletedAt: null,
    });
    expect(created.id).toBe('unit-task-1');

    const deleted = await adapter.db.softDeleteEntity('tasks', 'unit-task-1');
    expect(deleted).toBe(true);
    const afterDelete = await adapter.db.getSnapshot();
    expect(afterDelete.tasks.find((t) => t.id === 'unit-task-1')?.deletedAt).toBeTruthy();

    const restored = await adapter.db.restoreEntity('tasks', 'unit-task-1');
    expect(restored).toBe(true);
    expect(events).toContain('tasks');
    unsubscribe();
  });

  it('支持 AI 演示审批流、字段微调落盘、一键撤回、记忆中心与满 5 天关联洞察', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);

    const pendingBefore = await adapter.ai.listPendingRuns('demo-session-1');
    expect(pendingBefore.length).toBe(1);

    const resumed = await adapter.ai.resumePending({
      runId: pendingBefore[0].runId,
      approvedToolCallIds: [pendingBefore[0].pendingActions[0].toolCallId],
      modifiedArgsByToolCallId: {
        [pendingBefore[0].pendingActions[0].toolCallId]: {
          title: '复习分布式系统真题三套（已微调）',
        },
      },
    });
    expect(resumed.ok).toBe(true);
    expect(resumed.committedMutations).toBe(true);
    const undoToken = resumed.toolTrace[0]?.undoToken;
    expect(undoToken).toBeTruthy();

    const undoRes = await adapter.ai.undoAction(undoToken!);
    expect(undoRes.ok).toBe(true);

    const correlate = await adapter.ai.correlatePatterns(14);
    expect(correlate.minRequiredDays).toBe(5);
    expect(correlate.validSampleDays).toBe(5);
    expect(correlate.eligible).toBe(true);
    expect(correlate.metrics.length).toBeGreaterThanOrEqual(1);

    const energy = await adapter.ai.getEnergyBudget(MOBILE_ANCHOR_DATE);
    expect(energy.availableFocusMinutes).toBeGreaterThan(0);

    const memorySnap = await adapter.ai.getMemoryCenterSnapshot();
    expect(memorySnap.profileFields.length).toBeGreaterThanOrEqual(2);
    expect(memorySnap.pendingProposals.length).toBe(1);
    expect(memorySnap.memories.length).toBeGreaterThanOrEqual(2);
  });

  it('支持扫码/6 位配对码双通道局域网同步与不含密钥的 ZIP 离线备份', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);

    const badCode = await adapter.sync.pairWithCode('http://192.168.1.100:39200', '123');
    expect(badCode.ok).toBe(false);

    const okCode = await adapter.sync.pairWithCode('http://192.168.1.100:39200', '654321', {
      syncApiKey: true,
    });
    expect(okCode.ok).toBe(true);
    expect(okCode.apiKeyImported).toBe(true);

    const secretStatus = await adapter.secrets.getApiKeyStatus();
    expect(secretStatus.hasKey).toBe(true);

    const backup = await adapter.sync.exportBackupZip();
    expect(backup.ok).toBe(true);
    expect(backup.secretsExcluded).toBe(true);
  });
});

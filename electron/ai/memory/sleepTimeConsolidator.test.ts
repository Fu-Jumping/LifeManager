// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData } from '../../../src/types';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { SqliteStore } from '../../storage/sqliteStore';
import { consolidateOfflineMemories } from './sleepTimeConsolidator';

const createEmptyDBData = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  ...overrides,
});

describe('sleepTimeConsolidator', () => {
  it('多日证据阈值（>= 3 个不同日期）提升为 semantic/log_derived 并保留双时间轴 validFrom', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const consolidateTime = '2026-10-25T16:45:00.000Z';

    const dbData = createEmptyDBData({
      journals: {
        // 超出 lookbackDays=30 的历史日记（9月1日）不应被扫描
        '2026-09-01': {
          date: '2026-09-01',
          lifeLog: '晚上 23:00 睡觉。在图书馆复习高数。',
        },
        // 窗口内 2026-10-02（最早出现日）
        '2026-10-02': {
          date: '2026-10-02',
          lifeLog: '晚上 23:00 准时睡觉。下午在图书馆复习高数真题。',
        },
        // 仅出现 2 次的事实不应晋升（10-03 与 10-05）
        '2026-10-03': {
          date: '2026-10-03',
          lifeLog: '早上 6:30 起床。晚饭后在小区散步 30 分钟。',
        },
        '2026-10-05': {
          date: '2026-10-05',
          lifeLog: '23:00 入睡。晚上在小区散步 30 分钟。',
        },
        // 同日（10-05）重复提及起床不算第 2 个不同日期 -> 仅 1 天
        // 第 3 次出现散步（10-09）与第 2 次复习高数
        '2026-10-09': {
          date: '2026-10-09',
          lifeLog: '去图书馆复习高数。晚饭后去小区散步 30 分钟。',
        },
      },
      weeklyReviews: [
        // 已软删除周复盘应被跳过
        {
          id: 'wr-deleted',
          startDate: '2026-10-01',
          endDate: '2026-10-07',
          content: '早上 6:30 起床，晚上 23:00 睡觉',
          createdAt: '2026-10-07T20:00:00.000Z',
          updatedAt: '2026-10-07T20:00:00.000Z',
          deletedAt: '2026-10-08T10:00:00.000Z',
        },
        // 有效周复盘（endDate 2026-10-14 贡献第 3 个不同日期给 23:00 睡觉与高数）
        {
          id: 'wr-1',
          startDate: '2026-10-08',
          endDate: '2026-10-14',
          content: '本周保持 23:00 睡觉作息，持续在图书馆复习高数。',
          nextWeekPlan: '下周继续刷高数真题。',
          createdAt: '2026-10-14T21:00:00.000Z',
          updatedAt: '2026-10-14T21:00:00.000Z',
          deletedAt: null,
        },
      ],
    });

    const result = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: consolidateTime,
    });

    expect(result.scannedJournals).toBe(4);
    expect(result.scannedReviews).toBe(1);
    expect(result.promotedSemantic).toBe(3);
    expect(result.ranAt).toBe(consolidateTime);

    const semantics = repo.searchMemories({
      memoryTypes: ['semantic'],
      includeExcluded: false,
      limit: 20,
      nowIso: consolidateTime,
    });

    // 1. 23:00 入睡（10-02, 10-05, 10-14 三个不同日期）-> validFrom 取最早业务日纯日期 2026-10-02
    const sleepMem = semantics.find((m) => m.domain === 'sleep' && m.content.includes('23:00'));
    expect(sleepMem).toBeDefined();
    expect(sleepMem?.authority).toBe('log_derived');
    expect(sleepMem?.validFrom).toBe('2026-10-02');
    expect(sleepMem?.createdAt).toBe(consolidateTime);
    expect(sleepMem?.validFrom).not.toBe(sleepMem?.createdAt);
    expect(sleepMem?.provenance.length).toBe(3);

    // 2. 高数（10-02, 10-09, 10-14）
    const mathMem = semantics.find((m) => m.domain === 'study' && m.content.includes('高数'));
    expect(mathMem).toBeDefined();
    expect(mathMem?.authority).toBe('log_derived');
    expect(mathMem?.validFrom).toBe('2026-10-02');

    // 3. 通用具象习惯（散步 30 分钟：10-03, 10-05, 10-09）
    const walkMem = semantics.find((m) => m.content.includes('散步'));
    expect(walkMem).toBeDefined();
    expect(walkMem?.authority).toBe('log_derived');
    expect(walkMem?.validFrom).toBe('2026-10-03');

    // 仅 1 天出现的 6:30 起床不得被提升
    expect(semantics.some((m) => m.content.includes('06:30'))).toBe(false);

    // 再次幂等执行：不得产生重复 semantic 记忆
    const secondRun = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso: '2026-10-26T08:00:00.000Z',
    });
    expect(secondRun.promotedSemantic).toBe(0);

    store.close();
  });

  it('拒绝巴纳姆空洞日记语句；对 user_locked 与 excluded_from_ai 严格保护并遵守冷却期', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());

    // user_locked 的 sleep_target
    repo.upsertProfileField({
      fieldKey: 'sleep_target',
      category: 'wellness',
      label: '目标入睡时间',
      valueText: '22:00',
      actor: 'user',
      authority: 'user_locked',
      nowIso: '2026-10-01T08:00:00.000Z',
    });

    // excluded_from_ai 的 wake_target
    repo.upsertProfileField({
      fieldKey: 'wake_target',
      category: 'wellness',
      label: '目标起床时间',
      valueText: '06:00',
      actor: 'user',
      authority: 'user_locked',
      privacyLevel: 'excluded_from_ai',
      nowIso: '2026-10-01T08:00:00.000Z',
    });

    const dbData = createEmptyDBData({
      journals: {
        '2026-10-10': {
          date: '2026-10-10',
          lifeLog: '有时外向有时内向，追求进步又渴望安稳。晚上 23:30 睡觉，早上 07:30 起床。',
        },
        '2026-10-12': {
          date: '2026-10-12',
          lifeLog: '内心细腻敏感，顺应内心节律。23:30 睡觉，早上 07:30 起床。',
        },
        '2026-10-15': {
          date: '2026-10-15',
          lifeLog: '容易被外界干扰又想突破。坚持 23:30 入睡，07:30 起床。',
        },
      },
    });

    const r1 = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      nowIso: '2026-10-20T10:00:00.000Z',
    });

    // 巴纳姆语句被全部拦截；仅有 sleep_target 与 wake_target 两条结构化规律
    expect(r1.extractedFacts).toBe(2);
    expect(r1.proposedProfileUpdates).toBe(1);
    expect(r1.skippedExcluded).toBe(1);

    // user_locked 字段绝不被 AI 自动覆写
    expect(repo.getProfileField('sleep_target')?.valueText).toBe('22:00');
    expect(repo.getProfileField('wake_target')?.valueText).toBe('06:00');

    const pending = repo.listProfileProposals('pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.fieldKey).toBe('sleep_target');
    expect(pending[0]?.proposedValue).toBe('23:30');

    // 拒绝提案并进入 14 天冷却期
    repo.resolveProfileProposal(pending[0]!.id, 'rejected', {
      nowIso: '2026-10-20T12:00:00.000Z',
      cooldownDays: 14,
    });

    // 冷却期内再运行整固：不重复出提案
    const r2 = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      nowIso: '2026-10-28T10:00:00.000Z',
    });
    expect(r2.proposedProfileUpdates).toBe(0);

    // 冷却期结束后（> 14 天）再次运行：允许重新出提案
    const r3 = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      nowIso: '2026-11-05T10:00:00.000Z',
    });
    expect(r3.proposedProfileUpdates).toBe(1);

    store.close();
  });

  it('艾宾浩斯遗忘衰减归档：过期低重要性记忆归档，豁免 pinned、高重要性与近期访问记忆', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-10-30T12:00:00.000Z';

    // 1. 应归档：importance=3, pinned=false, lastConfirmedAt 45 天前, lastAccessedAt=null
    repo.addMemoryItem({
      id: 'mem-decay-target',
      memoryType: 'episodic',
      domain: 'lifestyle',
      title: '某天喝了一杯柠檬水',
      content: '45 天前在楼下买过一杯柠檬水',
      importance: 3,
      pinned: false,
      validFrom: '2026-09-15T00:00:00.000Z',
      createdAt: '2026-09-15T00:00:00.000Z',
      lastConfirmedAt: '2026-09-15T00:00:00.000Z',
      lastAccessedAt: null,
    });

    // 2. 豁免：虽然 importance=2 且创建时间 60 天前，但 lastAccessedAt 在 5 天前
    repo.addMemoryItem({
      id: 'mem-recent-accessed',
      memoryType: 'episodic',
      domain: 'lifestyle',
      title: '常用自习室座位号',
      content: '二楼靠窗 12 号座位有插座',
      importance: 2,
      pinned: false,
      validFrom: '2026-08-30T00:00:00.000Z',
      createdAt: '2026-08-30T00:00:00.000Z',
      lastConfirmedAt: '2026-08-30T00:00:00.000Z',
      lastAccessedAt: '2026-10-25T10:00:00.000Z',
    });

    // 3. 豁免：pinned=true，即使 importance=2 且 60 天未访问
    repo.addMemoryItem({
      id: 'mem-pinned-exempt',
      memoryType: 'semantic',
      domain: 'identity',
      title: '置顶身份记忆',
      content: '每天早上 7:00 服用维生素 D',
      importance: 2,
      pinned: true,
      validFrom: '2026-08-30T00:00:00.000Z',
      createdAt: '2026-08-30T00:00:00.000Z',
      lastConfirmedAt: '2026-08-30T00:00:00.000Z',
      lastAccessedAt: null,
    });

    // 4. 豁免：importance >= 9（重要度 9），即使 60 天未访问且未置顶
    repo.addMemoryItem({
      id: 'mem-high-importance-9',
      memoryType: 'semantic',
      domain: 'diet',
      title: '严重花生过敏',
      content: '对花生严重过敏，严禁任何含花生食品',
      importance: 9,
      pinned: false,
      validFrom: '2026-08-30T00:00:00.000Z',
      createdAt: '2026-08-30T00:00:00.000Z',
      lastConfirmedAt: '2026-08-30T00:00:00.000Z',
      lastAccessedAt: null,
    });

    // 5. 豁免：importance = 6（边界 >= 6 不归档）
    repo.addMemoryItem({
      id: 'mem-importance-6',
      memoryType: 'semantic',
      domain: 'study',
      title: '英语六级词汇书偏好',
      content: '习惯使用乱序版词书每日背 30 个单词',
      importance: 6,
      pinned: false,
      validFrom: '2026-08-30T00:00:00.000Z',
      createdAt: '2026-08-30T00:00:00.000Z',
      lastConfirmedAt: '2026-08-30T00:00:00.000Z',
      lastAccessedAt: null,
    });

    // 6. 豁免：importance=3 但仅 10 天前创建（未超 decayAfterDays=30）
    repo.addMemoryItem({
      id: 'mem-fresh-low',
      memoryType: 'episodic',
      domain: 'lifestyle',
      title: '上周借了书',
      content: '上周二借了一本《概率论习题集》',
      importance: 3,
      pinned: false,
      validFrom: '2026-10-20T00:00:00.000Z',
      createdAt: '2026-10-20T00:00:00.000Z',
      lastConfirmedAt: '2026-10-20T00:00:00.000Z',
      lastAccessedAt: null,
    });

    const result = consolidateOfflineMemories({
      dbData: createEmptyDBData(),
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 30,
      nowIso,
    });

    expect(result.archivedByDecay).toBe(1);
    expect(repo.getMemoryItem('mem-decay-target')?.status).toBe('archived');
    expect(repo.getMemoryItem('mem-recent-accessed')?.status).toBe('active');
    expect(repo.getMemoryItem('mem-pinned-exempt')?.status).toBe('active');
    expect(repo.getMemoryItem('mem-high-importance-9')?.status).toBe('active');
    expect(repo.getMemoryItem('mem-importance-6')?.status).toBe('active');
    expect(repo.getMemoryItem('mem-fresh-low')?.status).toBe('active');

    store.close();
  });

  it('演进同槽位作息（23:00 -> 00:30）、扫描多日聊天偏好并拦截敏感凭证', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());

    const phase1 = createEmptyDBData({
      journals: {
        '2026-11-18': { date: '2026-11-18', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-20': { date: '2026-11-20', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-22': { date: '2026-11-22', lifeLog: '晚上 23:00 睡觉。' },
      },
    });
    const r1 = consolidateOfflineMemories({
      dbData: phase1,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso: '2026-11-23T10:00:00.000Z',
    });
    expect(r1.promotedSemantic).toBe(1);

    const phase2 = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '最近改到 00:30 睡觉。请勿保存 sk-1234567890abcdef123456 到记忆。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '晚上 00:30 睡觉。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '连续几天都是 00:30 睡觉。' },
      },
      aiChatMessages: [
        {
          id: 'c1',
          sessionId: 's1',
          role: 'user',
          content: '我每周二晚 19:00 去操场慢跑 30 分钟。',
          status: 'complete',
          createdAt: '2026-12-05T19:00:00.000Z',
        },
        {
          id: 'c2',
          sessionId: 's1',
          role: 'user',
          content: '周四晚上也是 19:00 去操场慢跑 30 分钟，从不偷懒。',
          status: 'complete',
          createdAt: '2026-12-07T19:00:00.000Z',
        },
        {
          id: 'c3',
          sessionId: 's1',
          role: 'user',
          content: '周六又在操场慢跑 30 分钟，感觉轻松多了。',
          status: 'complete',
          createdAt: '2026-12-09T19:00:00.000Z',
        },
      ],
    });
    const r2 = consolidateOfflineMemories({
      dbData: phase2,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso: '2026-12-11T10:00:00.000Z',
    });
    expect(r2.promotedSemantic).toBeGreaterThanOrEqual(2);

    const semantics = repo.searchMemories({
      memoryTypes: ['semantic'],
      includeExcluded: false,
      limit: 20,
      nowIso: '2026-12-11T10:00:00.000Z',
    });
    expect(semantics.some((m) => m.content.includes('00:30'))).toBe(true);
    expect(semantics.some((m) => m.content.includes('23:00'))).toBe(false);
    expect(semantics.some((m) => m.content.includes('慢跑'))).toBe(true);
    expect(semantics.some((m) => m.content.includes('sk-123456'))).toBe(false);

    store.close();
  });

  it('reads canonical AIChatMessage.text, skips clearedAt/contextExcluded, and marks superseded memories invalidated with supersededBy (L-2)', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());

    const phase1 = createEmptyDBData({
      journals: {
        '2026-11-18': { date: '2026-11-18', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-20': { date: '2026-11-20', lifeLog: '晚上 23:00 睡觉。' },
        '2026-11-22': { date: '2026-11-22', lifeLog: '晚上 23:00 睡觉。' },
      },
    });
    const r1 = consolidateOfflineMemories({
      dbData: phase1,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso: '2026-11-23T10:00:00.000Z',
    });
    expect(r1.promotedSemantic).toBe(1);
    const oldSleep = repo.searchMemories({
      memoryTypes: ['semantic'],
      includeExcluded: true,
      limit: 10,
      nowIso: '2026-11-23T10:00:00.000Z',
    })[0]!;

    const nowIso = '2026-12-11T10:00:00.000Z';
    const dbData = createEmptyDBData({
      journals: {
        '2026-12-05': { date: '2026-12-05', lifeLog: '最近改到 00:30 睡觉。' },
        '2026-12-07': { date: '2026-12-07', lifeLog: '晚上 00:30 睡觉。' },
        '2026-12-09': { date: '2026-12-09', lifeLog: '连续几天都是 00:30 睡觉。' },
      },
      aiChatMessages: [
        {
          id: 'txt-1',
          sessionId: 's1',
          role: 'user',
          text: '我每周二晚 18:30 去泳池游泳 40 分钟。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-05T18:30:00.000Z',
        },
        {
          id: 'txt-2',
          sessionId: 's1',
          role: 'user',
          text: '周四晚 18:30 又去泳池游泳 40 分钟，感觉轻松。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-07T18:30:00.000Z',
        },
        {
          id: 'txt-3',
          sessionId: 's1',
          role: 'user',
          text: '周六晚 18:30 继续去泳池游泳 40 分钟。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-09T18:30:00.000Z',
        },
        {
          id: 'clr-1',
          sessionId: 's1',
          role: 'user',
          text: '每晚 21:00 弹吉他 30 分钟。',
          blocks: [],
          status: 'complete',
          clearedAt: '2026-12-10T00:00:00.000Z',
          createdAt: '2026-12-05T21:00:00.000Z',
        },
        {
          id: 'clr-2',
          sessionId: 's1',
          role: 'user',
          text: '每晚 21:00 弹吉他 30 分钟，坚持练习。',
          blocks: [],
          status: 'complete',
          clearedAt: '2026-12-10T00:00:00.000Z',
          createdAt: '2026-12-07T21:00:00.000Z',
        },
        {
          id: 'clr-3',
          sessionId: 's1',
          role: 'user',
          text: '每晚 21:00 弹吉他 30 分钟，很放松。',
          blocks: [],
          status: 'complete',
          clearedAt: '2026-12-10T00:00:00.000Z',
          createdAt: '2026-12-09T21:00:00.000Z',
        },
        {
          id: 'exc-1',
          sessionId: 's1',
          role: 'user',
          text: '每天早上 07:00 练毛笔字 20 分钟。',
          blocks: [],
          status: 'complete',
          contextExcluded: true,
          createdAt: '2026-12-05T07:00:00.000Z',
        },
        {
          id: 'exc-2',
          sessionId: 's1',
          role: 'user',
          text: '每天早上 07:00 练毛笔字 20 分钟，修身养性。',
          blocks: [],
          status: 'complete',
          contextExcluded: true,
          createdAt: '2026-12-07T07:00:00.000Z',
        },
        {
          id: 'exc-3',
          sessionId: 's1',
          role: 'user',
          text: '每天早上 07:00 练毛笔字 20 分钟，心静。',
          blocks: [],
          status: 'complete',
          contextExcluded: true,
          createdAt: '2026-12-09T07:00:00.000Z',
        },
      ],
    });

    const result = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      decayAfterDays: 45,
      nowIso,
    });
    expect(result.promotedSemantic).toBeGreaterThanOrEqual(2);

    const activeSemantics = repo.searchMemories({
      memoryTypes: ['semantic'],
      includeExcluded: true,
      limit: 20,
      nowIso,
    });
    expect(activeSemantics.some((m) => m.content.includes('游泳'))).toBe(true);
    expect(activeSemantics.some((m) => m.content.includes('吉他'))).toBe(false);
    expect(activeSemantics.some((m) => m.content.includes('毛笔字'))).toBe(false);

    const newSleep = activeSemantics.find((m) => m.content.includes('00:30'));
    expect(newSleep).toBeTruthy();

    const refreshedOld = repo.getMemoryItem(oldSleep.id);
    expect(refreshedOld?.status).toBe('invalidated');
    expect(refreshedOld?.invalidAt).toBe(nowIso);
    expect(refreshedOld?.supersededBy).toBe(newSleep?.id);

    store.close();
  });

  it('AI-025/AI-090/AI-091/AI-190：全类型隐私保护、否定/他称/午睡守卫、按最新确认排序与置顶/遗忘抑制、跳过 contextClearedAt 旧消息', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-12-30T10:00:00.000Z';

    // AI-025：procedural + local_only 的 wake_target 须阻止离线整固创建公开 semantic 副本
    repo.addMemoryItem({
      memoryType: 'procedural',
      domain: 'sleep',
      title: '目标起床时间',
      content: '目标起床时间为 07:00',
      tags: ['slot:wake_target', '睡眠', '起床', '07:00'],
      privacyLevel: 'local_only',
      validFrom: '2026-12-01T00:00:00.000Z',
    });

    // AI-091：手动置顶的 log_derived 记忆不得被自动作废
    const pinnedSleep = repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'sleep',
      title: '稳定入睡作息',
      content: '规律于 22:30 左右入睡',
      tags: ['slot:sleep_target', '睡眠', '作息', '22:30'],
      authority: 'log_derived',
      pinned: true,
      validFrom: '2026-12-01T00:00:00.000Z',
      lastConfirmedAt: '2026-12-01T00:00:00.000Z',
    });

    // AI-091：近期被用户显式遗忘的 log_derived 记忆次日不得复活
    const forgottenItem = repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'diet',
      title: '咖啡因与饮品规律',
      content: '多日记录显示饮品习惯：偏好拿铁咖啡',
      tags: ['slot:caffeine_habit', '饮食', '咖啡因'],
      authority: 'log_derived',
      validFrom: '2026-12-05T00:00:00.000Z',
    });
    repo.forgetMemoryItem(forgottenItem.id, {
      actor: 'user',
      reason: '不再需要',
      nowIso: '2026-12-28T10:00:00.000Z',
    });

    const dbData = createEmptyDBData({
      journals: {
        '2026-12-01': { date: '2026-12-01', lifeLog: '晚上 01:00 睡觉，早上 07:00 起床，午睡 12 点半，朋友不吃香菜，每天喝拿铁。' },
        '2026-12-02': { date: '2026-12-02', lifeLog: '晚上 01:00 睡觉，早上 07:00 起床，下午 1 点睡觉，昨天没忌口，每天喝拿铁。' },
        '2026-12-10': { date: '2026-12-10', lifeLog: '晚上 23:00 睡觉，早上 07:00 起床。' },
        '2026-12-11': { date: '2026-12-11', lifeLog: '晚上 23:00 睡觉，朋友不吃香菜，昨天没忌口。' },
        '2026-12-12': { date: '2026-12-12', lifeLog: '晚上 23:00 睡觉，下午 1 点睡觉，朋友不吃香菜，昨天没忌口，每天喝拿铁。' },
        '2026-12-29': { date: '2026-12-29', lifeLog: '晚上 01:00 睡觉。' },
      },
      aiChatSessions: [
        {
          id: 'sess-cleared',
          title: '已清上下文会话',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
          contextClearedAt: '2026-12-20T00:00:00.000Z',
        },
      ],
      aiChatMessages: [
        {
          id: 'mc-1',
          sessionId: 'sess-cleared',
          role: 'user',
          text: '每天晚上 21:00 固定弹吉他 30 分钟。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-05T21:00:00.000Z',
        },
        {
          id: 'mc-2',
          sessionId: 'sess-cleared',
          role: 'user',
          text: '每天晚上 21:00 固定弹吉他 30 分钟。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-06T21:00:00.000Z',
        },
        {
          id: 'mc-3',
          sessionId: 'sess-cleared',
          role: 'user',
          text: '每天晚上 21:00 固定弹吉他 30 分钟。',
          blocks: [],
          status: 'complete',
          createdAt: '2026-12-07T21:00:00.000Z',
        },
      ],
    });

    consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      nowIso,
    });

    const publicActive = repo.searchMemories({
      includeExcluded: false,
      includeLocalOnly: false,
      includeArchived: false,
      includeInvalidated: false,
      limit: 50,
      nowIso,
    });

    // AI-025：无公开起床副本
    expect(publicActive.some((m) => m.tags.includes('slot:wake_target'))).toBe(false);
    // AI-090：无午睡/下午睡/朋友不吃香菜/没忌口脏记忆
    expect(publicActive.some((m) => m.content.includes('12:30') || m.content.includes('13:00') || m.content.includes('香菜') || m.content.includes('忌口'))).toBe(false);
    // AI-091：置顶记忆仍保持 active；最新确认 01:00 胜出且 23:00 被作废；遗忘的拿铁未复活
    expect(repo.getMemoryItem(pinnedSleep.id)?.status).toBe('active');
    expect(publicActive.some((m) => m.content.includes('01:00'))).toBe(true);
    expect(publicActive.some((m) => m.content.includes('23:00'))).toBe(false);
    expect(publicActive.some((m) => m.content.includes('拿铁'))).toBe(false);
    // AI-190：contextClearedAt 之前的聊天记录未参与提炼
    expect(publicActive.some((m) => m.content.includes('弹吉他'))).toBe(false);

    store.close();
  });

  it('LM-035: suppresses forgotten user_explicit memories even after >200 non-forget audit log entries', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const nowIso = '2026-12-30T08:00:00.000Z';

    const explicit = repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'sleep',
      title: '稳定入睡作息',
      content: '习惯晚上 23:00 左右入睡',
      tags: ['slot:sleep_target', '睡眠', '入睡', '23:00'],
      authority: 'user_explicit',
      importance: 7,
      confidence: 0.9,
      createdAt: '2026-12-10T08:00:00.000Z',
    });
    repo.forgetMemoryItem(explicit.id, '用户主动遗忘');

    // 插入 >200 条非 forget 审计日志挤爆旧 limit=200 窗口
    const insertFiller = store.getDatabase().prepare(`
      INSERT INTO "memory_audit_log" (target_table, target_id, action, actor, before_json, after_json, reason, created_at)
      VALUES ('memory_items', ?, 'update', 'ai', '{}', '{"ok":true}', 'filler', '2026-12-20T00:00:00.000Z')
    `);
    for (let i = 0; i < 240; i += 1) {
      insertFiller.run(`filler-${i}`);
    }

    const dbData = createEmptyDBData({
      journals: {
        '2026-12-10': { date: '2026-12-10', lifeLog: '晚上 23:00 睡觉。' },
        '2026-12-11': { date: '2026-12-11', lifeLog: '晚上 23:00 睡觉。' },
        '2026-12-12': { date: '2026-12-12', lifeLog: '晚上 23:00 睡觉。' },
      },
    });

    consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 30,
      nowIso,
    });

    const active = repo.searchMemories({
      includeExcluded: false,
      includeLocalOnly: false,
      includeArchived: false,
      includeInvalidated: false,
      limit: 50,
      nowIso,
    });
    expect(active.some((m) => m.tags.includes('slot:sleep_target') && m.content.includes('23:00'))).toBe(false);
    expect(repo.listProfileProposals('pending').some((p) => p.fieldKey === 'sleep_target')).toBe(false);

    store.close();
  });

  it('LM-107 & LM-104: blocks re-extracting untagged local_only memories and clamps extreme lookbackDays/invalid nowIso', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());

    repo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'sleep',
      title: '私密入睡约定',
      content: '我的作息习惯：晚上 23:00 睡觉',
      tags: ['隐私'],
      privacyLevel: 'local_only',
      validFrom: '2026-12-01T00:00:00.000Z',
    });

    const dbData = createEmptyDBData({
      journals: {
        '2026-12-10': { date: '2026-12-10', lifeLog: '晚上 23:00 睡觉。' },
        '2026-12-11': { date: '2026-12-11', lifeLog: '晚上 23:00 睡觉。' },
        '2026-12-12': { date: '2026-12-12', lifeLog: '晚上 23:00 睡觉。' },
      },
    });

    const res = consolidateOfflineMemories({
      dbData,
      memoryRepo: repo,
      lookbackDays: 999_999,
      decayAfterDays: -5,
      nowIso: 'not-a-valid-iso',
    });
    expect(Number.isFinite(Date.parse(res.ranAt))).toBe(true);
    const publicActive = repo.searchMemories({
      includeExcluded: false,
      includeLocalOnly: false,
      includeArchived: false,
      includeInvalidated: false,
      limit: 50,
    });
    expect(publicActive.some((m) => m.tags.includes('slot:sleep_target'))).toBe(false);

    store.close();
  });

  it('A-SV-10 / A-SV-11 / A-SV-12: skips malformed non-string records, isolates cluster transaction failures, and lifts forget suppression after restore', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fixedNow = '2026-12-12T10:00:00.000Z';

    try {
      // A-SV-10: non-string review/journal/chat fields must not throw TypeError
      const malformedDb = createEmptyDBData({
        journals: {
          '2026-12-10': { date: 20261210 as unknown as string, lifeLog: 123 as unknown as string },
          '2026-12-11': { date: '2026-12-11', lifeLog: '晚上 23:00 睡觉。' },
          '2026-12-12': { date: '2026-12-12', lifeLog: '晚上 23:00 睡觉。' },
        },
        weeklyReviews: [
          {
            id: 999 as unknown as string,
            startDate: 123 as unknown as string,
            endDate: null as unknown as string,
            content: {} as unknown as string,
            nextWeekPlan: [] as unknown as string,
            createdAt: fixedNow,
            updatedAt: fixedNow,
          },
        ],
        aiChatMessages: [
          {
            id: 42 as unknown as string,
            sessionId: 'sess-1',
            role: 'user',
            status: 'complete',
            text: null as unknown as string,
            createdAt: 12345 as unknown as string,
          } as unknown as DBData['aiChatMessages'][number],
        ],
      });
      const malformedRes = consolidateOfflineMemories({
        dbData: malformedDb,
        memoryRepo: repo,
        lookbackDays: 30,
        nowIso: fixedNow,
      });
      expect(malformedRes.scannedJournals).toBeGreaterThanOrEqual(2);

      // A-SV-11: cluster transaction failure rolls back cleanly without aborting remaining clusters
      const multiDb = createEmptyDBData({
        journals: {
          '2026-12-09': { date: '2026-12-09', lifeLog: '晚上 23:00 睡觉。每天早上 7:00 起床。' },
          '2026-12-10': { date: '2026-12-10', lifeLog: '晚上 23:00 睡觉。每天早上 7:00 起床。' },
          '2026-12-11': { date: '2026-12-11', lifeLog: '晚上 23:00 睡觉。每天早上 7:00 起床。' },
        },
      });
      let failedOnce = false;
      const flakyRepo: AgentMemoryRepository = {
        ...repo,
        proposeProfileRevision: (args) => {
          if (!failedOnce) {
            failedOnce = true;
            throw new Error('SQLITE_BUSY');
          }
          return repo.proposeProfileRevision(args);
        },
      };
      const partialRes = consolidateOfflineMemories({
        dbData: multiDb,
        memoryRepo: flakyRepo,
        lookbackDays: 30,
        nowIso: fixedNow,
      });
      expect(partialRes.promotedSemantic).toBe(1);
      expect(partialRes.proposedProfileUpdates).toBe(1);

      // A-SV-12: soft forget followed by restore lifts 30-day suppression
      const existing = repo.searchMemories({ includeExcluded: false, limit: 20 })[0]!;
      const softForgotten = repo.softForgetMemoryItem!(existing.id, {
        actor: 'user',
        reason: '误删',
        nowIso: '2026-12-11T12:00:00.000Z',
      });
      expect(softForgotten.ok).toBe(true);
      const restored = repo.restoreForgottenMemoryItem!(existing.id, {
        actor: 'user',
        reason: '撤销遗忘',
        expectedDeletedAt: softForgotten.deletedAt,
        previousStatus: softForgotten.previousStatus,
        previousInvalidAt: softForgotten.previousInvalidAt,
        nowIso: '2026-12-11T12:01:00.000Z',
      });
      expect(restored.ok).toBe(true);
      // After removing the restored item row directly to test audit suppression alone,
      // the restore audit entry after forget means suppression is lifted.
      store.getDatabase().prepare('DELETE FROM "memory_items" WHERE id = ?').run(existing.id);
      store.getDatabase().prepare('DELETE FROM "memory_items_fts" WHERE memory_id = ?').run(existing.id);
      const afterRestoreRes = consolidateOfflineMemories({
        dbData: multiDb,
        memoryRepo: repo,
        lookbackDays: 30,
        nowIso: fixedNow,
      });
      expect(afterRestoreRes.promotedSemantic).toBeGreaterThanOrEqual(1);
    } finally {
      errSpy.mockRestore();
      store.close();
    }
  });

  it('prevents ReDoS, blocks privacy-protected slot profile proposals, ignores chat forget/questions & invalid calendar dates, and keeps forgotten caffeine_habit suppressed', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const fixedNow = '2026-12-15T10:00:00.000Z';

    try {
      // 1. ReDoS boundedness (< 250ms on adversarial 30KB clause)
      const redosStart = performance.now();
      consolidateOfflineMemories({
        dbData: createEmptyDBData({
          journals: {
            '2026-12-10': { date: '2026-12-10', lifeLog: `美式12点后${'不喝'.repeat(15_000)}` },
          },
        }),
        memoryRepo: repo,
        nowIso: fixedNow,
      });
      expect(performance.now() - redosStart).toBeLessThan(250);

      // 2. Privacy-protected slot memory (local_only) must skip proposeProfileRevision and count skippedExcluded
      repo.addMemoryItem({
        id: 'mem-private-sleep',
        memoryType: 'semantic',
        domain: 'sleep',
        title: '私密睡眠目标',
        content: '23:30 前入睡',
        tags: ['slot:sleep_target', '睡眠'],
        privacyLevel: 'local_only',
        authority: 'user_explicit',
        validFrom: '2026-12-01T00:00:00.000Z',
        createdAt: '2026-12-01T00:00:00.000Z',
        lastConfirmedAt: '2026-12-01T00:00:00.000Z',
      });
      const privRes = consolidateOfflineMemories({
        dbData: createEmptyDBData({
          journals: {
            '2026-12-10': { date: '2026-12-10', lifeLog: '今晚 23:00 睡觉。' },
            '2026-12-11': { date: '2026-12-11', lifeLog: '今晚 23:00 睡觉。' },
            '2026-12-12': { date: '2026-12-12', lifeLog: '今晚 23:00 睡觉。' },
          },
        }),
        memoryRepo: repo,
        nowIso: fixedNow,
      });
      expect(privRes.promotedSemantic).toBe(0);
      expect(privRes.proposedProfileUpdates).toBe(0);
      expect(privRes.skippedExcluded).toBe(1);
      expect(repo.listProfileProposals('pending')).toHaveLength(0);

      // 3. Chat questions/hypotheticals/forget directives and invalid calendar dates must not promote
      const chatRes = consolidateOfflineMemories({
        dbData: createEmptyDBData({
          journals: {
            '2026-02-31': { date: '2026-02-31', lifeLog: '每天早上 06:00 起床。' },
          },
          aiChatMessages: [
            { id: 'c1', sessionId: 's1', role: 'user', status: 'complete', text: '如果我每天早上06:00起床会怎样？', createdAt: '2026-12-10T09:00:00.000Z' },
            { id: 'c2', sessionId: 's1', role: 'user', status: 'complete', text: '忘掉早上06:00起床的记忆', createdAt: '2026-12-11T09:00:00.000Z' },
            { id: 'c3', sessionId: 's1', role: 'user', status: 'complete', text: '查一下我是不是早上06:00起床？', createdAt: '2026-12-12T09:00:00.000Z' },
          ] as unknown as DBData['aiChatMessages'],
        }),
        memoryRepo: repo,
        nowIso: fixedNow,
      });
      expect(chatRes.promotedSemantic).toBe(0);
      expect(chatRes.proposedProfileUpdates).toBe(0);

      // 4. Forgotten inline caffeine_habit stays suppressed during consolidation of prior journals
      const cafItem = repo.addMemoryItem({
        id: 'mem-caf-inline',
        memoryType: 'semantic',
        domain: 'diet',
        title: '咖啡因与饮品习惯',
        content: '每天喝美式咖啡',
        tags: ['slot:caffeine_habit', '饮食', '咖啡因'],
        validFrom: '2026-12-10T00:00:00.000Z',
        createdAt: '2026-12-10T00:00:00.000Z',
        lastConfirmedAt: '2026-12-10T00:00:00.000Z',
      });
      repo.forgetMemoryItem(cafItem.id, { actor: 'user', reason: '不再需要', nowIso: '2026-12-13T10:00:00.000Z' });
      const cafRes = consolidateOfflineMemories({
        dbData: createEmptyDBData({
          journals: {
            '2026-12-10': { date: '2026-12-10', lifeLog: '上午喝了一杯冰美式。' },
            '2026-12-11': { date: '2026-12-11', lifeLog: '上午喝了一杯无糖美式。' },
            '2026-12-12': { date: '2026-12-12', lifeLog: '上午喝了一杯黑咖啡美式。' },
          },
        }),
        memoryRepo: repo,
        nowIso: fixedNow,
      });
      expect(cafRes.promotedSemantic).toBe(0);
      expect(cafRes.proposedProfileUpdates).toBe(0);
    } finally {
      store.close();
    }
  });

  it('excludes user-deleted (archivedAt), legacy deletedAt, and incognito chat sessions from offline memory consolidation', () => {
    const store = SqliteStore.open(':memory:');
    const repo = createAgentMemoryRepository(store.getDatabase());
    const fixedNow = '2026-12-15T10:00:00.000Z';

    try {
      const archivedAndIncognitoRes = consolidateOfflineMemories({
        dbData: createEmptyDBData({
          aiChatSessions: [
            {
              id: 'sess-archived',
              title: '已删除会话',
              createdAt: '2026-12-09T09:00:00.000Z',
              updatedAt: '2026-12-12T09:00:00.000Z',
              archivedAt: '2026-12-13T09:00:00.000Z',
            },
            {
              id: 'sess-incognito-flag',
              title: '无痕会话',
              createdAt: '2026-12-09T09:00:00.000Z',
              updatedAt: '2026-12-12T09:00:00.000Z',
              incognito: true,
            },
          ] as unknown as DBData['aiChatSessions'],
          aiChatMessages: [
            { id: 'ma1', sessionId: 'sess-archived', role: 'user', status: 'complete', text: '我每天晚上 23:00 睡觉。', createdAt: '2026-12-10T09:00:00.000Z' },
            { id: 'ma2', sessionId: 'sess-archived', role: 'user', status: 'complete', text: '我每天晚上 23:00 睡觉。', createdAt: '2026-12-11T09:00:00.000Z' },
            { id: 'ma3', sessionId: 'sess-archived', role: 'user', status: 'complete', text: '我每天晚上 23:00 睡觉。', createdAt: '2026-12-12T09:00:00.000Z' },
            { id: 'mi1', sessionId: 'sess-incognito-flag', role: 'user', status: 'complete', text: '我上午喝一杯无糖美式。', createdAt: '2026-12-10T09:00:00.000Z' },
            { id: 'mi2', sessionId: 'sess-incognito-flag', role: 'user', status: 'complete', text: '我上午喝一杯无糖美式。', createdAt: '2026-12-11T09:00:00.000Z' },
            { id: 'mi3', sessionId: 'sess-incognito-flag', role: 'user', status: 'complete', text: '我上午喝一杯无糖美式。', createdAt: '2026-12-12T09:00:00.000Z' },
          ] as unknown as DBData['aiChatMessages'],
        }),
        memoryRepo: repo,
        nowIso: fixedNow,
      });

      expect(archivedAndIncognitoRes.promotedSemantic).toBe(0);
      expect(archivedAndIncognitoRes.proposedProfileUpdates).toBe(0);
      expect(repo.searchMemories({ status: 'active' })).toHaveLength(0);
      expect(repo.listProfileProposals('pending')).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});
